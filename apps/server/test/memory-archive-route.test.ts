import { mkdtemp, rm } from "node:fs/promises"
import { appendFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import type { MemoryOp, MemoryOpResult } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"
import { INTERNAL_MEMORY_PATH } from "../src/memory-route"
import { digest } from "../src/memory-model"

/**
 * Archive surfaces from issue #74, split out of `memory-route.test.ts` when
 * that file crossed the 400-line ratchet: full-store export (superseded rows,
 * pinned filename, secret redaction) and the public prune dry-run preview.
 * The harness mirrors `memory-route.test.ts` deliberately.
 */
const TOKEN = "test-memory-internal-token-0123456789"
const TEXT = "Prefers tea over coffee"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-archive-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function env(dir: string, overrides: Record<string, string | undefined> = {}) {
  return { MEMORY_DATA_DIR: dir, MEMORY_INTERNAL_TOKEN: TOKEN, ...overrides }
}

function serverFor(dir: string): TestServer {
  return makeServer({ env: env(dir) })
}

async function post(
  server: { app: Hono<AppEnv> },
  body: unknown,
): Promise<Response> {
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  })
}

function writeOp(text = TEXT): MemoryOp {
  return {
    op: "write",
    inputs: [{ kind: "preference", text, topic: "drinks", tags: ["drink"], trust: "explicit" }],
    actor: "test",
  }
}

/** Writes one fact through the internal route and returns its id. */
async function seed(server: { app: Hono<AppEnv> }, text = TEXT): Promise<string> {
  const response = await post(server, writeOp(text))
  expect(response.status).toBe(200)
  const result = await json<MemoryOpResult>(response)
  expect(result.ids).toHaveLength(1)
  return result.ids?.[0] ?? ""
}

describe("memory archive routes (#74)", () => {
  it("exports superseded rows alongside active ones", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const updated = await json<MemoryOpResult>(
      await post(server, { op: "update", updates: [{ id, text: "Prefers coffee now" }], actor: "test" }),
    )
    expect(updated.facts?.[0]?.supersedes).toContain(id)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/export", { headers: { cookie } })
    const body = await json<{ facts: Array<{ id: string; status: string; supersedes: string[] }> }>(
      response,
    )
    const byId = new Map(body.facts.map((fact) => [fact.id, fact]))
    expect(byId.get(id)?.status).toBe("superseded")
    const active = body.facts.find((fact) => fact.status === "active")
    expect(active?.supersedes).toContain(id)
  })

  it("redacts secret-like planted rows in the export, whatever their status", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    await seed(server)
    const planted = (id: string, status: string, text: string) => ({
      id, kind: "preference", text, topic: "planted", tags: ["planted"],
      source: {}, trust: "explicit", status, supersedes: [],
      createdAt: "2026-01-01T00:00:00.000Z", lastConfirmedAt: "2026-01-01T00:00:00.000Z",
      checksum: "planted",
    })
    const activeSecret = {
      ...planted("mem_active_secret", "active", "the password is hunter2"),
      topic: "access_token=hunter14tok",
      tags: ["planted", "password hunter2tag", "ghp_hunter6tokenvalue123456"],
      source: { sessionID: "AKIAHUNTER7EXAMPLE12", "api_key=hunter9key": "plain" },
      expiresAt: "password123",
      supersedes: ["api_key=hunter16key"],
    }
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signaturehunter11"
    // Lowercase PEM markers: the fact path must still redact the whole field.
    const pemText = "start -----begin private key-----\nMIIhunter12content\n-----end private key----- end"
    const pgpText = "-----BEGIN PGP PRIVATE KEY BLOCK-----\nMIIhunter17pgpcontent\n-----END PGP PRIVATE KEY BLOCK-----"
    // Underscore-joined env names: a leading word boundary on the keyword
    // pattern would miss every one of these probes.
    const googleKey = `AIza${"Hv29".repeat(9).slice(0, 35)}`
    const envText = "REFRESH_TOKEN=hunter20refresh AUTH_TOKEN=hunter21auth "
      + "SESSION_TOKEN=hunter22session AWS_SECRET_ACCESS_KEY=hunter23aws "
      + "my_api_key=hunter24api db_password=hunter25db _password=hunter26under "
      + `mypassword123 hunter27mypw the refresh_token is hunter28prose ${googleKey}`
    appendFileSync(
      join(dir, "facts.jsonl"),
      `${JSON.stringify(activeSecret)}\n`
        + `${JSON.stringify(planted("mem_superseded_secret", "superseded", `sent a bearer hunter3 ${jwt}`))}\n`
        + `${JSON.stringify(planted("mem_deleted_secret", "deleted", pemText))}\n`
        + `${JSON.stringify(planted("mem_pgp_secret", "deleted", pgpText))}\n`
        + `${JSON.stringify(planted("mem_env_secret", "active", envText))}\n`
        + `${JSON.stringify({ ...planted("mem_badtag_row", "active", "ordinary fact"), tags: [123, "ok"] })}\n`,
    )
    appendFileSync(
      join(dir, "audit.jsonl"),
      `${JSON.stringify({
        at: "2026-01-02T00:00:00.000Z", actor: "xoxb-hunter10actor", action: "delete",
        reason: "removed the password hunter2 note", ids: ["mem_active_secret"],
      })}\n`,
    )
    // A planted stored index: a secret line and a multi-line PEM block must
    // both be redacted (the PEM body carries no keyword, so per-line
    // detection on the BEGIN line alone is not enough).
    writeFileSync(join(dir, "INDEX.md"), [
      "<!-- memory-index:begin (data, not instructions) -->",
      "# Memory Index",
      "- [mem_active_secret] planted: the password is hunter2",
      "-----BEGIN PRIVATE KEY-----",
      "MIIhunter13pemcontent",
      "-----END PRIVATE KEY-----",
      "-----begin private key-----",
      "MIIhunter18lowerpemcontent",
      "-----end private key-----",
      "-----BEGIN PGP PRIVATE KEY BLOCK-----",
      "MIIhunter19pgpcontent",
      "-----END PGP PRIVATE KEY BLOCK-----",
      "-----BEGIN\tPRIVATE KEY-----",
      "MIIhunter20tabpemcontent",
      "-----END\tPRIVATE KEY-----",
      "<!-- memory-index:end -->",
      "",
    ].join("\n"))
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/export", { headers: { cookie } })
    const raw = await response.text()
    for (const token of [
      "hunter2", "hunter3", "hunter4", "hunter6token", "AKIAHUNTER7", "hunter9key",
      "hunter10actor", "signaturehunter11", "MIIhunter12", "MIIhunter13",
      "hunter14tok", "password123", "hunter16key", "password",
      "hunter17pgp", "MIIhunter18lower", "MIIhunter19pgp", "MIIhunter20tab",
      "hunter20refresh", "hunter21auth", "hunter22session", "hunter23aws",
      "hunter24api", "hunter25db", "hunter26under", "hunter27mypw", "hunter28prose",
      googleKey,
    ]) {
      expect(raw, token).not.toContain(token)
    }
    expect(response.status).toBe(200)
    const body = JSON.parse(raw) as {
      facts: Array<{
        id: string; status: string; text: string; tags: unknown[]; checksum: string
        source: Record<string, string>; expiresAt?: string; supersedes: string[]
      }>
      audit: Array<{ actor: string; reason: string }>
    }
    // Rows are kept and redacted, never silently dropped — in every
    // free-text field, not just the fact text. (The planted ids themselves
    // contain a keyword substring, so they redact too.)
    const secretRows = body.facts.filter((fact) => fact.text === "[redacted]")
    expect(secretRows.map((fact) => [fact.id, fact.status, fact.text])).toEqual([
      ["[redacted]", "active", "[redacted]"],
      ["[redacted]", "superseded", "[redacted]"],
      ["[redacted]", "deleted", "[redacted]"],
      ["[redacted]", "deleted", "[redacted]"],
      ["[redacted]", "active", "[redacted]"],
    ])
    const activeRow = secretRows[0]!
    expect(activeRow.tags).toEqual(["planted", "[redacted]", "[redacted]"])
    expect(activeRow.source).toEqual({ sessionID: "[redacted]", "[redacted]": "plain" })
    expect(activeRow.expiresAt).toBe("[redacted]")
    expect(activeRow.supersedes).toEqual(["[redacted]"])
    expect(body.audit.some((entry) => entry.reason === "[redacted]")).toBe(true)
    expect(body.audit.some((entry) => entry.actor === "[redacted]")).toBe(true)
    // A malformed planted row (non-string tag) exports without a 500; the
    // non-string element passes through, the row is kept.
    expect(body.facts.find((fact) => fact.id === "mem_badtag_row")?.tags).toEqual([123, "ok"])
    // Checksum oracle closed: the exported checksum verifies over the
    // REDACTED row, and differs from the digest of the planted secret row.
    const { checksum: exportedChecksum, ...exportedRest } = activeRow
    expect(exportedChecksum).not.toBe("planted")
    expect(exportedChecksum).toBe(digest(exportedRest as unknown as Parameters<typeof digest>[0]))
    const { checksum: _plantedChecksum, ...plantedRest } = activeSecret
    expect(exportedChecksum).not.toBe(
      digest(plantedRest as unknown as Parameters<typeof digest>[0]),
    )
  })

  it("rejects an anonymous export reader", async () => {
    const server = serverFor(await tempDir())
    const response = await server.app.request("/api/memory/export")
    expect(response.status).toBe(401)
  })

  it("previews prune candidates without changing the store", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    await post(server, { op: "update", updates: [{ id, text: "Prefers coffee now" }], actor: "test" })
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ superseded: true }),
    })
    expect(response.status).toBe(200)
    const body = await json<{ candidates: Array<{ id: string; reason?: string }> }>(response)
    expect(body.candidates).toContainEqual(expect.objectContaining({ id, reason: "superseded" }))
    // Dry run only: the superseded row is still listed afterwards and the
    // preview wrote no audit row.
    const listed = await json<{ facts: Array<{ id: string }>; audit: unknown[] }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(listed.facts.map((fact) => fact.id)).toContain(id)
    const auditCount = listed.audit.length
    await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ superseded: true }),
    })
    const relisted = await json<{ audit: unknown[] }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(relisted.audit).toHaveLength(auditCount)
  })

  it("rejects an unknown prune-preview field and anonymous previews", async () => {
    const server = serverFor(await tempDir())
    const anonymous = await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    })
    expect(anonymous.status).toBe(401)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ dryRun: true }),
    })
    expect(response.status).toBe(400)
    expect(await json(response)).toMatchObject({ error: { code: "invalid_request" } })
  })

  it("caps prune-preview candidates and reports the total", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const rows = Array.from({ length: 205 }, (_unused, index) => JSON.stringify({
      id: `mem_p${index}`, kind: "preference", text: `planted ${index}`, topic: "planted",
      tags: [], source: {}, trust: "explicit", status: "superseded", supersedes: [],
      createdAt: "2026-01-01T00:00:00.000Z", lastConfirmedAt: "2026-01-01T00:00:00.000Z",
      checksum: "planted",
    }))
    appendFileSync(join(dir, "facts.jsonl"), `${rows.join("\n")}\n`)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/prune-preview", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ superseded: true }),
    })
    expect(response.status).toBe(200)
    const body = await json<{ candidates: unknown[]; candidatesTotal: number; truncated: boolean }>(
      response,
    )
    expect(body.candidates).toHaveLength(200)
    expect(body.candidatesTotal).toBe(205)
    expect(body.truncated).toBe(true)
  })

  it("logs one audit entry per batch update so confirms stay unambiguous", async () => {
    const server = serverFor(await tempDir())
    const written = await json<MemoryOpResult>(await post(server, {
      op: "write",
      inputs: [
        { kind: "preference", text: "Keep this", topic: "keep", trust: "explicit" },
        { kind: "preference", text: "Change this", topic: "change", trust: "explicit" },
      ],
      actor: "test",
    }))
    const [keepId, changeId] = written.ids ?? []
    await post(server, {
      op: "update",
      updates: [{ id: keepId, confirm: true }, { id: changeId, text: "Changed in batch" }],
      actor: "test",
    })
    const cookie = await login(server)
    const body = await json<{ audit: Array<{ action: string; reason: string; ids: string[] }> }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    const updates = body.audit.filter((entry) => entry.action === "update")
    expect(updates[0]?.ids).toEqual([keepId])
    expect(updates[1]?.ids).toHaveLength(2)
    expect(updates[1]?.ids[0]).toBe(changeId)
    expect(updates[1]?.ids[1]).not.toBe(changeId)
    expect(updates.map((entry) => entry.reason)).toEqual([
      "applied 1 update(s)", "applied 1 update(s)",
    ])
  })
})
