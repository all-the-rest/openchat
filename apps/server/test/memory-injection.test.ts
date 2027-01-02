import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Hono } from "hono"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MEMORY_INDEX_KEY } from "@openchat/contracts"
import { BackendError, currentHansUser, runWithHansUser } from "@openchat/opencode"
import type { MemoryOp, MemoryOpResult, SessionInfo } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { json, login, makeConfig, makeServer } from "./helpers"
import type { TestServer } from "./helpers"
import { createMemoryInvalidator } from "../src/memory-instructions"
import { registerMemoryInternalRoute } from "../src/memory-route"
import { createMemoryStore } from "../src/memory-store"
import { SessionOwners } from "../src/session-owners"

const TOKEN = "test-memory-internal-token-0123456789"
const TEXT = "Prefers tea over coffee"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-injection-"))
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
  return server.app.request("/internal/memory", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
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

describe("memory injection on session create", () => {
  it("keeps internal own notes out of the global memory index", async () => {
    const server = serverFor(await tempDir())
    const id = await seed(server, "Prefers oat milk")
    const cookie = await login(server)
    const created = await json<SessionInfo>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    const injected = server.backend.getInstruction(created.id, MEMORY_INDEX_KEY) ?? ""
    expect(injected).toContain("# Memory Index")
    expect(injected).not.toContain(id)
    expect(injected).not.toContain("Prefers oat milk")

    // An internal update stays own: it never appears in a later session either.
    await post(server, {
      op: "update",
      updates: [{ id, text: "Prefers soy milk" }],
      actor: "test",
    })
    const next = await json<SessionInfo>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    const updated = server.backend.getInstruction(next.id, MEMORY_INDEX_KEY) ?? ""
    expect(updated).not.toContain(id)
    expect(updated).not.toContain("Prefers soy milk")
  })

  it("injects shared facts but not own notes into a session", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const write = (text: string, scope: "shared" | "own") => store.write([{
      kind: "preference", text, topic: "drinks", trust: "explicit",
    }], "test", scope)[0]!.id
    const sharedID = write("Shared preference", "shared")
    const ownID = write("Agent private note", "own")
    const server = serverFor(dir)
    const cookie = await login(server)
    const created = await json<SessionInfo>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    const injected = server.backend.getInstruction(created.id, MEMORY_INDEX_KEY) ?? ""
    expect(injected).toContain(sharedID)
    expect(injected).toContain("Shared preference")
    expect(injected).not.toContain(ownID)
    expect(injected).not.toContain("Agent private note")
    // mem_find is deliberately unchanged: the agent can still pull own notes.
    expect(store.find({ queries: ["private"] }).map((row) => row.id)).toContain(ownID)
  })
})

describe("memory invalidation", () => {
  it("re-puts the index to a noted session after a write", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const put = vi.spyOn(server.backend, "putInstruction")
    const cookie = await login(server)
    const created = await json<SessionInfo>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    put.mockClear()
    await post(server, writeOp())
    expect(put).toHaveBeenCalledWith(created.id, MEMORY_INDEX_KEY, expect.stringContaining("# Memory Index"))
  })

  it("recovers sessions listed by the backend after a restart", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const sessionID = `ses_after_restart_${dir}`
    const backend = {
      putInstruction: vi.fn(async () => {}),
      listSessions: vi.fn(async () => [{ id: sessionID }]),
    }
    // A fresh route instance owns a fresh invalidator, as after a restart.
    const app = new Hono<AppEnv>()
    registerMemoryInternalRoute(app, {
      config: makeConfig(env(dir)),
      store,
      backends: backend,
    })
    const response = await post({ app }, writeOp())
    expect(response.status).toBe(200)
    expect(backend.listSessions).toHaveBeenCalled()
    expect(backend.putInstruction).toHaveBeenCalledWith(
      sessionID, MEMORY_INDEX_KEY, expect.stringContaining("# Memory Index"),
    )
  })

  it("treats an unsupported putInstruction as terminal for the session", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const sessionID = `session-unsupported-${dir}`
    const backend = {
      putInstruction: vi.fn(async () => {
        throw new BackendError("unsupported", "Hans instructions are per-agent (hans#64)")
      }),
      listSessions: vi.fn(async () => [{ id: sessionID }]),
    }
    const invalidator = createMemoryInvalidator(backend, store)
    await invalidator.discover([{ id: sessionID }])
    await invalidator.discover([{ id: sessionID }])
    // The Hans stub can never accept the put: discovery must not retry it on
    // every later session list.
    expect(backend.putInstruction).toHaveBeenCalledTimes(1)
  })

  it("retries discovery after a transient putInstruction failure", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const sessionID = `session-transient-${dir}`
    const backend = {
      putInstruction: vi.fn(async () => {
        throw new Error("host down")
      }),
    }
    const invalidator = createMemoryInvalidator(backend, store)
    await invalidator.discover([{ id: sessionID }])
    await invalidator.discover([{ id: sessionID }])
    expect(backend.putInstruction).toHaveBeenCalledTimes(2)
  })

  it("stops re-putting into a session whose refresh put is unsupported", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const sessionID = `session-refresh-unsupported-${dir}`
    let putsForSession = 0
    const backend = {
      putInstruction: vi.fn(async (id: string) => {
        if (id !== sessionID) return
        putsForSession += 1
        if (putsForSession > 1) {
          throw new BackendError("unsupported", "Hans instructions are per-agent (hans#64)")
        }
      }),
    }
    const invalidator = createMemoryInvalidator(backend, store)
    // First pass plants the index (session becomes active + injected).
    await invalidator.discover([{ id: sessionID }])
    expect(putsForSession).toBe(1)
    // The refresh put now fails unsupported: terminal-marked, removed from
    // the active set, so later invalidations make no further puts.
    await invalidator.invalidate()
    await invalidator.invalidate()
    await invalidator.discover([{ id: sessionID }])
    expect(putsForSession).toBe(2)
  })

  it("ignores host errors on a re-put", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const backend = { putInstruction: vi.fn(async () => { throw new Error("host down") }) }
    const invalidator = createMemoryInvalidator(backend, store)
    const sessionID = `session-host-error-${dir}`
    invalidator.noteSession(sessionID)
    registerMemoryInternalRoute(new Hono<AppEnv>(), {
      config: makeConfig(env(dir)),
      store,
      invalidator,
    })
    await expect(invalidator.invalidate()).resolves.toBeUndefined()
    expect(backend.putInstruction).toHaveBeenCalledWith(
      sessionID, MEMORY_INDEX_KEY, expect.stringContaining("# Memory Index"),
    )
  })

  it("re-puts only into sessions owned by the current principal (#97)", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const owners = new SessionOwners()
    const alice = "u_alice00000001"
    const bob = "u_bob000000002"
    const aliceSession = `ses_alice_${dir}`
    const bobSession = `ses_bob_${dir}`
    const unregistered = `ses_nobody_${dir}`
    owners.record(aliceSession, alice)
    owners.record(bobSession, bob)
    const backend = { putInstruction: vi.fn(async (_id: string, _key: string, _value: string) => {}) }
    const invalidator = createMemoryInvalidator(backend, store, {
      owners,
      principal: currentHansUser,
    })

    // Both sessions are active in the one process-wide set, and the index
    // rendered here is Alice's: Bob's chat must never receive it.
    await runWithHansUser(alice, async () => {
      for (const id of [aliceSession, bobSession, unregistered]) invalidator.noteSession(id)
      await invalidator.invalidate()
    })
    expect(backend.putInstruction.mock.calls.map(([id]) => id)).toEqual([aliceSession])

    backend.putInstruction.mockClear()
    await runWithHansUser(bob, async () => {
      await invalidator.invalidate()
    })
    expect(backend.putInstruction.mock.calls.map(([id]) => id)).toEqual([bobSession])
  })
})

describe("memory discovery beyond the chat route", () => {
  it("plants the index into a session the BFF did not create", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    // The Code UI talks to OpenCode directly: the session only ever exists in
    // the backend's list, never in a `POST /api/sessions` of this app.
    const external = await runWithHansUser(server.principal, () => server.backend.createSession({
      directory: server.config.WORKSPACE_DIR,
    }))
    expect(server.backend.getInstruction(external.id, MEMORY_INDEX_KEY)).toBeUndefined()

    const response = await server.app.request("/api/sessions", { headers: { cookie } })
    expect(response.status).toBe(200)
    expect(server.backend.getInstruction(external.id, MEMORY_INDEX_KEY)).toContain(
      "# Memory Index",
    )
  })

  it("does not retry an unsupported plant for a route-created session", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    // Hans stub: instruction puts are unsupported (per-agent instructions).
    const put = vi
      .spyOn(server.backend, "putInstruction")
      .mockRejectedValue(new BackendError("unsupported", "Hans per-agent instructions"))
    const created = await server.app.request("/api/sessions", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ title: "Hans chat" }),
    })
    // Creation still succeeds; only the convenience plant is skipped.
    expect(created.status).toBe(200)
    const session = await json<SessionInfo>(created)
    const putsForSession = () =>
      put.mock.calls.filter(([sessionID]) => sessionID === session.id)
    expect(putsForSession()).toHaveLength(1)
    // Not noted active-as-planted and terminal-marked: listing (discovery)
    // must not retry the futile put into this session.
    await server.app.request("/api/sessions", { headers: { cookie } })
    await server.app.request("/api/sessions", { headers: { cookie } })
    expect(putsForSession()).toHaveLength(1)
  })

  it("never injects the index into a session twice", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    const created = await json<SessionInfo>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    expect(server.backend.getInstruction(created.id, MEMORY_INDEX_KEY)).toContain("# Memory Index")

    const put = vi.spyOn(server.backend, "putInstruction")
    await server.app.request("/api/sessions", { headers: { cookie } })
    await server.app.request("/api/sessions", { headers: { cookie } })
    // The create route already planted it; discovery must skip the session
    // instead of writing a second copy on every list.
    expect(put.mock.calls.filter(([sessionID]) => sessionID === created.id)).toHaveLength(0)
  })

  it("plants a backend-only session once across repeated discovery passes", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    const external = await runWithHansUser(server.principal, () => server.backend.createSession({
      directory: server.config.WORKSPACE_DIR,
    }))
    const put = vi.spyOn(server.backend, "putInstruction")
    await server.app.request("/api/sessions", { headers: { cookie } })
    await server.app.request("/api/sessions", { headers: { cookie } })
    expect(put.mock.calls.filter(([sessionID]) => sessionID === external.id)).toHaveLength(1)
  })

  it("reuses the session list the route already read", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    await server.backend.createSession({ directory: server.config.WORKSPACE_DIR })
    const list = vi.spyOn(server.backend, "listSessions")
    await server.app.request("/api/sessions", { headers: { cookie } })
    expect(list).toHaveBeenCalledTimes(1)
  })
})
