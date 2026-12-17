import { mkdtemp, rm } from "node:fs/promises"
import { appendFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import { memoryWriteInputSchema } from "@openchat/contracts"
import type { MemoryFact, MemoryOp, MemoryOpResult, MemoryWriteInput } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { json, login, makeServer } from "./helpers"
import { INTERNAL_MEMORY_PATH } from "../src/memory-route"
import { digest } from "../src/memory-model"
import { createMemoryStore } from "../src/memory-store"

/**
 * First wave of #101: scope is stamped by the trusted route caller, never by
 * a request body or a model argument. Legacy rows stay unknown and keep their
 * original checksums.
 */
const TOKEN = "test-memory-scope-token-0123456789"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-scope-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function input(overrides: Partial<MemoryWriteInput> = {}): MemoryWriteInput {
  return { kind: "preference", text: "Prefers tea", topic: "drinks", ...overrides }
}

function restOf(fact: MemoryFact): Omit<MemoryFact, "checksum"> {
  const { checksum: _checksum, ...rest } = fact
  return rest
}

function legacyFact(overrides: Record<string, unknown> = {}): MemoryFact {
  const base = {
    id: "mem_legacy", kind: "preference", text: "Legacy fact", topic: "legacy",
    tags: [], source: {}, trust: "explicit", status: "active", supersedes: [],
    createdAt: "2026-01-01T00:00:00.000Z", lastConfirmedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
  return { ...base, checksum: digest(base as unknown as Omit<MemoryFact, "checksum">) } as MemoryFact
}

function serverFor(dir: string) {
  return makeServer({ env: { MEMORY_DATA_DIR: dir, MEMORY_INTERNAL_TOKEN: TOKEN } })
}

async function post(server: { app: Hono<AppEnv> }, body: unknown): Promise<Response> {
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  })
}

describe("memory scope: store and checksums (#101)", () => {
  it("stamps the server scope on write and includes it in the checksum", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const own = store.write([input()], "agent", "own")[0]!
    const shared = store.write([input({ topic: "shared", text: "Shared fact" })], "owner", "shared")[0]!
    expect(own.scope).toBe("own")
    expect(shared.scope).toBe("shared")
    expect(own.checksum).toBe(digest(restOf(own)))
    const { scope: _scope, ...withoutScope } = restOf(own)
    expect(own.checksum).not.toBe(digest(withoutScope))
  })

  it("keeps a legacy fact without scope valid under its old checksum", async () => {
    const dir = await tempDir()
    const legacy = legacyFact()
    appendFileSync(join(dir, "facts.jsonl"), `${JSON.stringify(legacy)}\n`)
    const loaded = createMemoryStore({ dir }).facts()[0]!
    expect(loaded).not.toHaveProperty("scope")
    expect(loaded.checksum).toBe(digest(restOf(loaded)))
    // A legacy row is never backfilled by a read, a confirm or a supersession.
    const store = createMemoryStore({ dir })
    const confirmed = store.update([{ id: loaded.id, confirm: true }], "owner")[0]!
    expect(confirmed).not.toHaveProperty("scope")
    expect(confirmed.checksum).toBe(digest(restOf(confirmed)))
  })

  it("stamps scope on the new row of a changed update and keeps the old row's scope", async () => {
    const store = createMemoryStore({ dir: await tempDir() })
    const own = store.write([input()], "agent", "own")[0]!
    const next = store.update([{ id: own.id, text: "Changed by owner" }], "owner", "shared")[0]!
    expect(next.scope).toBe("shared")
    expect(next.checksum).toBe(digest(restOf(next)))
    const retired = store.facts().find((fact) => fact.id === own.id)!
    expect(retired.scope).toBe("own")
    expect(retired.checksum).toBe(digest(restOf(retired)))
  })

  it("ignores a scope carried on the write input; only the server argument counts", async () => {
    const store = createMemoryStore({ dir: await tempDir() })
    const forged = { ...input(), scope: "own" } as MemoryWriteInput
    const fact = store.write([forged], "owner", "shared")[0]!
    expect(fact.scope).toBe("shared")
    expect(memoryWriteInputSchema.parse({ ...input(), scope: "own" })).not.toHaveProperty("scope")
  })

  it("does not dedupe identical text across scopes in either direction", async () => {
    const sharedFirst = createMemoryStore({ dir: await tempDir() })
    const shared = sharedFirst.write([input()], "owner", "shared")[0]!
    const own = sharedFirst.write([input()], "agent", "own")[0]!
    expect(own.id).not.toBe(shared.id)
    expect(own.scope).toBe("own")
    expect(sharedFirst.facts()).toHaveLength(2)
    // Same-scope dedupe is unchanged.
    expect(sharedFirst.write([input()], "owner", "shared")[0]!.id).toBe(shared.id)

    const ownFirst = createMemoryStore({ dir: await tempDir() })
    const first = ownFirst.write([input()], "agent", "own")[0]!
    const second = ownFirst.write([input()], "owner", "shared")[0]!
    expect(second.id).not.toBe(first.id)
    expect(first.scope).toBe("own")
    expect(second.scope).toBe("shared")
  })
})

describe("memory scope: archive and routes (#101)", () => {
  it("filters archive search by scope and treats legacy rows as unknown", async () => {
    const dir = await tempDir()
    appendFileSync(join(dir, "facts.jsonl"), `${JSON.stringify(legacyFact())}\n`)
    const store = createMemoryStore({ dir })
    store.write([input({ topic: "own", text: "Own note" })], "agent", "own")
    store.write([input({ topic: "shared", text: "Shared fact" })], "owner", "shared")
    const at = Date.now()
    expect(store.archiveSearch({ scope: "own" }, at).facts.map((fact) => fact.topic)).toEqual(["own"])
    expect(store.archiveSearch({ scope: "shared" }, at).facts.map((fact) => fact.topic)).toEqual(["shared"])
    expect(store.archiveSearch({}, at).total).toBe(3)
  })

  it("stamps own through the internal route and ignores a client-supplied scope", async () => {
    const server = serverFor(await tempDir())
    const response = await post(server, {
      op: "write",
      inputs: [{ ...input(), scope: "shared" }],
      actor: "agent",
      scope: "shared",
    } as unknown as MemoryOp)
    expect(response.status).toBe(200)
    const result = await json<MemoryOpResult>(response)
    const id = result.ids?.[0] ?? ""
    const fetched = await json<MemoryOpResult>(await post(server, { op: "get", ids: [id] }))
    expect(fetched.facts?.[0]?.scope).toBe("own")
    // The same forgery on an internal update entry is ignored too.
    const updated = await post(server, {
      op: "update",
      updates: [{ id, text: "Changed by agent", scope: "shared" }],
      actor: "curator",
      scope: "shared",
    } as unknown as MemoryOp)
    expect(updated.status).toBe(200)
    expect((await json<MemoryOpResult>(updated)).facts?.[0]?.scope).toBe("own")
  })

  it("stamps shared on the owner PATCH and rejects a client-supplied scope", async () => {
    const server = serverFor(await tempDir())
    const seeded = await post(server, {
      op: "write", inputs: [input()], actor: "agent",
    } satisfies MemoryOp)
    const id = (await json<MemoryOpResult>(seeded)).ids?.[0] ?? ""
    expect(id).not.toBe("")
    const cookie = await login(server)
    const patch = await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "Owner correction" }),
    })
    expect(patch.status).toBe(200)
    expect((await json<MemoryFact>(patch)).scope).toBe("shared")
    const forged = await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "Again", scope: "own" }),
    })
    expect(forged.status).toBe(400)
  })

  it("keeps an own note's scope on a confirm-only owner PATCH", async () => {
    const server = serverFor(await tempDir())
    const seeded = await post(server, {
      op: "write", inputs: [input()], actor: "agent",
    } satisfies MemoryOp)
    const id = (await json<MemoryOpResult>(seeded)).ids?.[0] ?? ""
    const cookie = await login(server)
    const patch = await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    })
    expect(patch.status).toBe(200)
    const fact = await json<MemoryFact>(patch)
    expect(fact.id).toBe(id)
    expect(fact.scope).toBe("own")
  })

  it("accepts scope on the public archive query and rejects invalid values", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    const valid = await server.app.request("/api/memory/search?scope=own", { headers: { cookie } })
    expect(valid.status).toBe(200)
    expect((await json<{ facts: MemoryFact[] }>(valid)).facts).toEqual([])
    const invalid = await server.app.request("/api/memory/search?scope=global", { headers: { cookie } })
    expect(invalid.status).toBe(400)
  })

  it("exports scope on facts (redacted when secret-like) and never duplicates it into audit", async () => {
    const dir = await tempDir()
    appendFileSync(join(dir, "facts.jsonl"), `${JSON.stringify(legacyFact({
      id: "mem_planted_scope", scope: "xoxb-hunter10scope",
    }))}\n`)
    const store = createMemoryStore({ dir })
    store.write([input()], "agent", "own")
    store.write([input({ topic: "shared", text: "Shared fact" })], "owner", "shared")
    const server = serverFor(dir)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/export", { headers: { cookie } })
    expect(response.status).toBe(200)
    const raw = await response.text()
    expect(raw).not.toContain("xoxb-hunter10scope")
    const body = JSON.parse(raw) as { facts: MemoryFact[]; audit: Record<string, unknown>[] }
    const scopes = body.facts.map((fact) => fact.scope)
    expect(scopes).toEqual(expect.arrayContaining(["own", "shared", "[redacted]"]))
    const planted = body.facts.find((fact) => fact.id === "mem_planted_scope")!
    expect(planted.checksum).toBe(digest(restOf(planted)))
    expect(body.audit.every((entry) => !("scope" in entry))).toBe(true)
  })
})
