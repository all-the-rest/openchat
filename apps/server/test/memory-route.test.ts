import { mkdtemp, rm } from "node:fs/promises"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import type { MemoryOp, MemoryOpResult } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { makeConfig, json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"
import {
  INTERNAL_MEMORY_PATH,
  MEMORY_BODY_MAX_BYTES,
  registerMemoryInternalRoute,
} from "../src/memory-route"
import { createMemoryStore } from "../src/memory-store"

const TOKEN = "test-memory-internal-token-0123456789"
const TEXT = "Prefers tea over coffee"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-route-"))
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

interface PostOptions {
  /** Defaults to the configured token; `null` omits the header entirely. */
  auth?: string | null
  headers?: Record<string, string>
}

async function post(
  server: { app: Hono<AppEnv> },
  body: unknown,
  options: PostOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json", ...options.headers }
  const auth = options.auth === undefined ? `Bearer ${TOKEN}` : options.auth
  if (auth !== null) headers.authorization = auth
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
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

describe("memory internal route: bearer auth", () => {
  it("accepts the configured token without a session", async () => {
    const response = await post(serverFor(await tempDir()), { op: "stats" })
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await json<MemoryOpResult>(response)).toMatchObject({ ok: true })
  })

  it.each([
    ["a missing header", { auth: null }],
    ["a wrong token", { auth: "Bearer wrong-token" }],
    ["a shorter token", { auth: `Bearer ${TOKEN.slice(0, -1)}` }],
    ["a longer token", { auth: `Bearer ${TOKEN}x` }],
    ["a basic credential", { auth: `Basic ${TOKEN}` }],
    ["an empty bearer", { auth: "Bearer " }],
  ])("rejects %s", async (_label, options) => {
    const response = await post(serverFor(await tempDir()), { op: "stats" }, options)
    expect(response.status).toBe(401)
    expect(await json(response)).toMatchObject({ error: { code: "unauthorized" } })
  })

  it("answers 503 when the token is unconfigured", async () => {
    const dir = await tempDir()
    const config = { ...makeConfig(env(dir)), MEMORY_INTERNAL_TOKEN: "" }
    const app = new Hono<AppEnv>()
    registerMemoryInternalRoute(app, { config, store: createMemoryStore({ dir }) })
    const response = await app.request(INTERNAL_MEMORY_PATH, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ op: "stats" }),
    })
    expect(response.status).toBe(503)
    expect(await json(response)).toMatchObject({ error: { code: "memory_unavailable" } })
  })
})

describe("memory internal route: request shape", () => {
  it("requires a JSON content type", async () => {
    const response = await post(serverFor(await tempDir()), { op: "stats" }, {
      headers: { "content-type": "text/plain" },
    })
    expect(response.status).toBe(415)
    expect(await json(response)).toMatchObject({ error: { code: "unsupported_media_type" } })
  })

  it("answers 413 above the envelope cap", async () => {
    const response = await post(serverFor(await tempDir()), {
      op: "write",
      inputs: [{ kind: "preference", text: "x".repeat(MEMORY_BODY_MAX_BYTES), topic: "big", actor: "t" }],
      actor: "test",
    })
    expect(response.status).toBe(413)
    expect(await json(response)).toMatchObject({ error: { code: "payload_too_large" } })
  })

  it.each([
    ["a malformed body", "{"],
    ["a non-object body", "null"],
    ["an unknown op", JSON.stringify({ op: "unknown" })],
    ["an empty batch", JSON.stringify({ op: "write", inputs: [], actor: "test" })],
  ])("rejects %s", async (_label, body) => {
    const response = await post(serverFor(await tempDir()), body)
    expect(response.status).toBe(400)
    expect(await json(response)).toMatchObject({ error: { code: "memory_invalid" } })
  })

  it("returns a compact error result when the store rejects content", async () => {
    const response = await post(serverFor(await tempDir()), {
      op: "write",
      inputs: [{ kind: "preference", text: "my password is secret", topic: "bad", actor: "t" }],
      actor: "test",
    })
    expect(response.status).toBe(400)
    expect(await json<MemoryOpResult>(response)).toMatchObject({ ok: false })
  })
})

describe("memory internal route: operations", () => {
  it("index returns the current push layer", async () => {
    const result = await json<MemoryOpResult>(await post(serverFor(await tempDir()), { op: "index" }))
    expect(result.ok).toBe(true)
    expect(result.index).toContain("# Memory Index")
    expect(typeof result.entries).toBe("number")
  })

  it("write returns the new ids", async () => {
    const dir = await tempDir()
    expect(await seed(serverFor(dir))).toMatch(/^mem_/)
  })

  it("find ranks matching facts", async () => {
    const server = serverFor(await tempDir())
    await seed(server)
    const result = await json<MemoryOpResult>(
      await post(server, { op: "find", queries: ["tea"], limit: 10 }),
    )
    expect(result.rows).toHaveLength(1)
    expect(result.rows?.[0]?.text).toBe(TEXT)
  })

  it("get returns full facts", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const result = await json<MemoryOpResult>(await post(server, { op: "get", ids: [id] }))
    expect(result.facts?.map((fact) => fact.id)).toEqual([id])
  })

  it("update supersedes the old fact", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const result = await json<MemoryOpResult>(
      await post(server, {
        op: "update",
        updates: [{ id, text: "Prefers coffee now" }],
        actor: "test",
      }),
    )
    expect(result.facts?.[0]?.text).toBe("Prefers coffee now")
    expect(result.facts?.[0]?.supersedes).toContain(id)
  })

  it("delete keeps the row and records the reason", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const result = await json<MemoryOpResult>(
      await post(server, { op: "delete", ids: [id], reason: "obsolete", actor: "test" }),
    )
    expect(result.ids).toEqual([id])
    const fetched = await json<MemoryOpResult>(await post(server, { op: "get", ids: [id] }))
    expect(fetched.facts?.[0]?.status).toBe("deleted")
  })

  it("prune lists candidates on a dry run", async () => {
    const server = serverFor(await tempDir())
    await seed(server)
    const result = await json<MemoryOpResult>(
      await post(server, { op: "prune", dryRun: true, actor: "test" }),
    )
    expect(result.ok).toBe(true)
    expect(Array.isArray(result.candidates)).toBe(true)
    expect(result.removed).toEqual([])
  })

  it("stats reports counts", async () => {
    const server = serverFor(await tempDir())
    await seed(server)
    const result = await json<MemoryOpResult>(await post(server, { op: "stats" }))
    expect(result.stats?.active).toBe(1)
  })

  it("refuses a write at the facts cap with a stable 507 and no store path", async () => {
    const dir = await tempDir()
    const server = makeServer({ env: env(dir, { MEMORY_MAX_FACTS_BYTES: "1" }) })
    const response = await post(server, writeOp())
    expect(response.status).toBe(507)
    const body = await json<{ error: { code: string; message: string } }>(response)
    expect(body.error.code).toBe("memory_store_full")
    expect(body.error.message).toBe("Memory storage is full")
    expect(JSON.stringify(body)).not.toContain(dir)
    expect(existsSync(join(dir, "facts.jsonl"))).toBe(false)
  })
})

describe("memory public routes", () => {
  it("rejects an anonymous reader", async () => {
    const server = serverFor(await tempDir())
    const response = await server.app.request("/api/memory")
    expect(response.status).toBe(401)
  })

  it("lists facts, audit and index", async () => {
    const server = serverFor(await tempDir())
    await seed(server)
    const cookie = await login(server)
    const body = await json<{ facts: unknown[]; audit: unknown[]; index: string }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(body.facts).toHaveLength(1)
    expect(body.audit.length).toBeGreaterThan(0)
    expect(body.index).toContain("# Memory Index")
  })

  it("renders the stored index on GET instead of regenerating it", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    await seed(server)
    const indexPath = join(dir, "INDEX.md")
    expect(readFileSync(indexPath, "utf8")).toContain("# Memory Index")
    // A GET must answer from the file and leave it untouched; a regenerated
    // copy would overwrite this sentinel.
    writeFileSync(indexPath, "stored-index-sentinel\n")
    const cookie = await login(server)
    const body = await json<{ index: string }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(body.index).toBe("stored-index-sentinel\n")
    expect(readFileSync(indexPath, "utf8")).toBe("stored-index-sentinel\n")
  })

  it("does not create INDEX.md when a GET finds no stored copy", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    await seed(server)
    const indexPath = join(dir, "INDEX.md")
    rmSync(indexPath)
    const cookie = await login(server)
    const body = await json<{ index: string }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(body.index).toContain("# Memory Index")
    expect(existsSync(indexPath)).toBe(false)
  })

  it("refreshes the stored index on the mutation path", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const id = await seed(server, "Prefers tea")
    const cookie = await login(server)
    const before = readFileSync(join(dir, "INDEX.md"), "utf8")
    await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "Prefers coffee", confirm: true }),
    })
    const after = readFileSync(join(dir, "INDEX.md"), "utf8")
    expect(after).not.toBe(before)
    expect(after).toContain("Prefers coffee")
  })

  it("patches a fact through the owner route", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const cookie = await login(server)
    const response = await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "Prefers tea with milk", status: "active", confirm: true }),
    })
    expect(response.status).toBe(200)
    expect(await json<{ text: string }>(response)).toMatchObject({ text: "Prefers tea with milk" })
  })

  it("rejects a malformed patch", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const cookie = await login(server)
    const response = await server.app.request(`/api/memory/${id}`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ trust: "unknown" }),
    })
    expect(response.status).toBe(400)
  })

  it("deletes with a reason", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const cookie = await login(server)
    const response = await server.app.request(`/api/memory/${id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ reason: "owner request" }),
    })
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({ ok: true })
    const listed = await json<{ facts: Array<{ status: string }> }>(
      await server.app.request("/api/memory", { headers: { cookie } }),
    )
    expect(listed.facts[0]?.status).toBe("deleted")
  })

  it("requires a reason to delete", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server)
    const cookie = await login(server)
    const response = await server.app.request(`/api/memory/${id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(response.status).toBe(400)
  })

  it("exports a JSON attachment", async () => {
    const server = serverFor(await tempDir())
    await seed(server)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/export", { headers: { cookie } })
    expect(response.status).toBe(200)
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="openchat-memory.json"',
    )
    expect(response.headers.get("content-type")).toContain("application/json")
    const body = await json<{ facts: unknown[]; audit: unknown[]; index: string }>(response)
    expect(body.facts).toHaveLength(1)
    expect(body.audit.length).toBeGreaterThan(0)
  })

})
