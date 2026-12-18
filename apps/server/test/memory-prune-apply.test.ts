import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import type { MemoryOp, MemoryOpResult } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"
import { INTERNAL_MEMORY_PATH } from "../src/memory-route"
import { createMemoryStore } from "../src/memory-store"

/**
 * Follow-up #102: owner-confirmed prune apply path. Dry-run preview stays
 * unchanged; apply requires literal `confirm: true`, stamps the signed-in
 * actor in the audit row, and invalidates the injected index.
 */
const TOKEN = "test-memory-internal-token-0123456789"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-prune-apply-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function serverFor(dir: string): TestServer {
  return makeServer({ env: { MEMORY_DATA_DIR: dir, MEMORY_INTERNAL_TOKEN: TOKEN } })
}

async function post(server: { app: Hono<AppEnv> }, body: unknown): Promise<Response> {
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  })
}

async function seed(server: { app: Hono<AppEnv> }, text: string): Promise<string> {
  const response = await post(server, {
    op: "write",
    inputs: [{ kind: "preference", text, topic: "drinks", trust: "explicit" }],
    actor: "agent",
  } satisfies MemoryOp)
  expect(response.status).toBe(200)
  return (await json<MemoryOpResult>(response)).ids?.[0] ?? ""
}

async function applyPrune(
  server: TestServer, cookie: string, body: unknown,
): Promise<Response> {
  return server.app.request("/api/memory/prune", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("memory prune apply (#102)", () => {
  it("requires explicit literal confirmation and rejects unknown fields", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const id = await seed(server, "Old habit")
    await post(server, {
      op: "update", updates: [{ id, text: "New habit" }], actor: "owner",
    } satisfies MemoryOp)
    const cookie = await login(server)
    for (const body of [
      {}, { confirm: false, superseded: true }, { confirm: "yes", superseded: true },
      { confirm: true, dryRun: false }, { confirm: true, superseded: "yes" },
      { confirm: true, maxAgeDays: 0 }, { confirm: true, maxBytes: 0 },
      { confirm: true, maxBytes: 8 * 1024 * 1024 + 1 }, { confirm: true, extra: 1 },
    ]) {
      const response = await applyPrune(server, cookie, body)
      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(await json(response), JSON.stringify(body))
        .toMatchObject({ error: { code: "invalid_request" } })
    }
    // Nothing was removed and no prune audit row was written.
    const body = await json<{
      facts: Array<{ id: string; status: string }>
      audit: Array<{ action: string }>
    }>(await server.app.request("/api/memory", { headers: { cookie } }))
    expect(body.facts.find((fact) => fact.id === id)?.status).toBe("superseded")
    expect(body.audit.some((entry) => entry.action === "prune")).toBe(false)
    const anonymous = await server.app.request("/api/memory/prune", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirm: true, superseded: true }),
    })
    expect(anonymous.status).toBe(401)
  })

  it("applies a confirmed superseded prune, returns removed ids and audits the owner", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const old = await seed(server, "Superseded fact")
    const keep = await seed(server, "Active fact")
    await post(server, {
      op: "update", updates: [{ id: old, text: "Replacement fact" }], actor: "agent",
    } satisfies MemoryOp)
    const cookie = await login(server)
    const preview = await json<{ candidates: Array<{ id: string; reason: string }> }>(
      await server.app.request("/api/memory/prune-preview", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ superseded: true }),
      }),
    )
    expect(preview.candidates).toContainEqual(expect.objectContaining({
      id: old, reason: "superseded",
    }))
    const response = await applyPrune(server, cookie, { confirm: true, superseded: true })
    expect(response.status).toBe(200)
    const applied = await json<{ ok: boolean; removed: string[] }>(response)
    expect(applied.ok).toBe(true)
    expect(applied.removed).toContain(old)
    expect(applied.removed).not.toContain(keep)
    const listed = await json<{
      facts: Array<{ id: string; status: string }>
      audit: Array<{ action: string; actor: string; ids: string[]; reason: string }>
    }>(await server.app.request("/api/memory", { headers: { cookie } }))
    expect(listed.facts.find((fact) => fact.id === keep)?.status).toBe("active")
    // Plain prune leaves a deleted tombstone for the pruned id.
    expect(listed.facts.find((fact) => fact.id === old)?.status).toBe("deleted")
    const pruneAudit = listed.audit.filter((entry) => entry.action === "prune").at(-1)
    expect(pruneAudit).toMatchObject({
      actor: server.accounts.users()[0]?.email,
      reason: "pruned 1 fact(s)",
    })
    expect(pruneAudit?.ids).toContain(old)
  })

  it("applies all candidates beyond the 200-row preview cap", async () => {
    const dir = await tempDir()
    let clock = Date.parse("2026-01-01T00:00:00.000Z")
    const store = createMemoryStore({ dir, now: () => new Date((clock += 60_000)) })
    const ids = store.write(
      Array.from({ length: 205 }, (_, index) => ({
        kind: "preference" as const,
        text: `Bulk fact ${index}`,
        topic: "bulk",
        trust: "explicit" as const,
      })),
      "agent",
    ).map((fact) => fact.id)
    expect(ids).toHaveLength(205)
    store.update(ids.map((id) => ({ id, text: `${id} replacement` })), "agent")
    const server = serverFor(dir)
    const cookie = await login(server)
    const preview = await json<{
      candidates: Array<{ id: string }>
      candidatesTotal: number
      truncated: boolean
    }>(await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ superseded: true }),
    }))
    expect(preview.candidates).toHaveLength(200)
    expect(preview.candidatesTotal).toBe(205)
    expect(preview.truncated).toBe(true)
    const response = await applyPrune(server, cookie, { confirm: true, superseded: true })
    expect(response.status).toBe(200)
    const applied = await json<{ ok: boolean; removed: string[] }>(response)
    expect(applied.removed).toHaveLength(205)
    for (const id of ids) expect(applied.removed).toContain(id)
  })

  it("applies a confirmed maxBytes prune and compacts the facts file", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const first = await seed(server, "First fact")
    const second = await seed(server, "Second fact")
    const cookie = await login(server)
    const response = await applyPrune(server, cookie, { confirm: true, maxBytes: 1 })
    expect(response.status).toBe(200)
    const applied = await json<{ removed: string[] }>(response)
    expect(applied.removed).toEqual(expect.arrayContaining([first, second]))
    const listed = await json<{
      facts: Array<{ id: string }>
      audit: Array<{ action: string; reason: string }>
    }>(await server.app.request("/api/memory", { headers: { cookie } }))
    expect(listed.facts).toHaveLength(0)
    const pruneAudit = listed.audit.filter((entry) => entry.action === "prune").at(-1)
    expect(pruneAudit?.reason).toBe("pruned 2 fact(s)")
  })
})
