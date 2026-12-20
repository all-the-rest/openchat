import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { MemoryFact, MemoryOp, MemoryOpResult, MemorySettings } from "@openchat/contracts"
import { json, login, makeServer } from "./helpers"
import { INTERNAL_MEMORY_PATH } from "../src/memory-route"
import { createMemoryStore } from "../src/memory-store"
import { createOwnedMemoryStore } from "../src/owner-stores"

/**
 * Shared-memory master switch (#74): a per-owner BFF setting that governs
 * what agents see (injected index and find/get), never the owner archive and
 * never the saved facts themselves.
 */
const TOKEN = "test-memory-settings-token-0123456789"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-settings-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function serverFor(dir: string) {
  return makeServer({ env: { MEMORY_DATA_DIR: dir, MEMORY_INTERNAL_TOKEN: TOKEN } })
}

async function post(
  server: { app: ReturnType<typeof makeServer>["app"] }, body: unknown,
): Promise<Response> {
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  })
}

async function putSettings(
  server: { app: ReturnType<typeof makeServer>["app"] }, cookie: string, body: unknown,
): Promise<Response> {
  return server.app.request("/api/memory/settings", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("shared-memory switch: route", () => {
  it("requires authentication and defaults to sharing on", async () => {
    const server = serverFor(await tempDir())
    expect((await server.app.request("/api/memory/settings")).status).toBe(401)
    const cookie = await login(server)
    const response = await server.app.request("/api/memory/settings", { headers: { cookie } })
    expect(response.status).toBe(200)
    expect(await json<MemorySettings>(response)).toEqual({ sharedMemory: true })
  })

  it("persists a validated change and rejects unknown or non-boolean fields", async () => {
    const server = serverFor(await tempDir())
    const cookie = await login(server)
    const saved = await putSettings(server, cookie, { sharedMemory: false })
    expect(saved.status).toBe(200)
    expect(await json<MemorySettings>(saved)).toEqual({ sharedMemory: false })
    const reread = await server.app.request("/api/memory/settings", { headers: { cookie } })
    expect(await json<MemorySettings>(reread)).toEqual({ sharedMemory: false })

    expect((await putSettings(server, cookie, { sharedMemory: "no" })).status).toBe(400)
    expect((await putSettings(server, cookie, { sharedMemory: true, extra: 1 })).status).toBe(400)
    expect((await putSettings(server, cookie, {})).status).toBe(400)
    // A rejected write leaves the stored value untouched.
    const still = await server.app.request("/api/memory/settings", { headers: { cookie } })
    expect(await json<MemorySettings>(still)).toEqual({ sharedMemory: false })
  })

  it("does not rewrite saved facts or the audit log", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    store.write([{ kind: "preference", text: "Likes tea", topic: "drinks" }], "owner", "shared")
    store.write([{ kind: "profile", text: "Own note", topic: "self" }], "agent", "own")
    const server = serverFor(dir)
    const cookie = await login(server)
    const before = createMemoryStore({ dir })
    const factsBefore = before.facts()
    const auditBefore = before.audit()
    expect((await putSettings(server, cookie, { sharedMemory: false })).status).toBe(200)
    expect(createMemoryStore({ dir }).facts()).toEqual(factsBefore)
    expect(createMemoryStore({ dir }).audit()).toEqual(auditBefore)
  })

  it("falls back to the defaults on a malformed settings file", async () => {
    const dir = await tempDir()
    await createMemoryStore({ dir }).write(
      [{ kind: "preference", text: "Likes tea", topic: "drinks" }], "owner", "shared",
    )
    await writeFile(join(dir, "settings.json"), "{not json")
    expect(createMemoryStore({ dir }).settings()).toEqual({ sharedMemory: true })
  })
})

describe("shared-memory switch: agent exposure", () => {
  async function seeded(): Promise<string> {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    store.write([{ kind: "preference", text: "Shared tea fact", topic: "drinks" }], "owner", "shared")
    store.write([{ kind: "profile", text: "Own private fact", topic: "self" }], "agent", "own")
    return dir
  }

  it("empties the injected index and hides shared rows from find/get", async () => {
    const dir = await seeded()
    const store = createMemoryStore({ dir })
    expect(store.renderIndex().index).toContain("Shared tea fact")
    expect(store.find({ queries: ["fact"] })).toHaveLength(2)
    const allIds = store.facts().map((fact) => fact.id)
    expect(store.get(allIds)).toHaveLength(2)

    store.updateSettings({ sharedMemory: false })
    expect(store.renderIndex().entries).toBe(0)
    expect(store.renderIndex().index).not.toContain("Shared tea fact")
    // A stored INDEX.md from before the switch cannot leak back in.
    expect(store.readIndex()).not.toContain("Shared tea fact")
    const rows = store.find({ queries: ["fact"] })
    expect(rows).toHaveLength(1)
    expect(store.get(allIds).map((fact) => fact.topic)).toEqual(["self"])

    // The owner archive still sees every row; only agent exposure changed.
    expect(store.facts()).toHaveLength(2)
    expect(store.archiveSearch({}, Date.now()).total).toBe(2)
  })

  it("keeps own notes available through the internal route when sharing is off", async () => {
    const dir = await seeded()
    const server = serverFor(dir)
    const cookie = await login(server)
    await putSettings(server, cookie, { sharedMemory: false })
    const found = await json<MemoryOpResult>(await post(server, {
      op: "find", queries: ["fact"],
    } satisfies MemoryOp))
    expect(found.rows?.map((row) => row.topic)).toEqual(["self"])
    const facts = await json<MemoryOpResult>(await post(server, {
      op: "get", ids: createMemoryStore({ dir }).facts().map((fact) => fact.id),
    } satisfies MemoryOp))
    expect(facts.facts?.map((fact: MemoryFact) => fact.scope)).toEqual(["own"])
  })
})

describe("shared-memory switch: storage", () => {
  it("writes settings.json with the store's private file mode", async () => {
    const dir = await tempDir()
    createMemoryStore({ dir }).updateSettings({ sharedMemory: false })
    expect(statSync(join(dir, "settings.json")).mode & 0o777).toBe(0o600)
  })

  it("resets the switch on delete-all", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    store.updateSettings({ sharedMemory: false })
    store.wipe()
    expect(store.settings()).toEqual({ sharedMemory: true })
  })

  it("keeps one value per account", async () => {
    const dir = await tempDir()
    let principal = "owner"
    const stores = createOwnedMemoryStore({
      rootDir: dir,
      ownerPrincipal: "owner",
      principal: () => principal,
    })
    stores.updateSettings({ sharedMemory: false })
    principal = "second-account"
    // A fresh account has its own file and therefore its own default.
    expect(stores.settings()).toEqual({ sharedMemory: true })
    principal = "owner"
    expect(stores.settings()).toEqual({ sharedMemory: false })
  })
})

describe("shared-memory switch: agent ops", () => {
  /** Seeds one shared and one own fact, retires both, then switches sharing off. */
  async function gatedServer() {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    const shared = store.write(
      [{ kind: "preference", text: "Shared secret plan", topic: "shared" }], "owner", "shared",
    )[0]!
    const own = store.write(
      [{ kind: "profile", text: "Own plan", topic: "own" }], "agent", "own",
    )[0]!
    // Retired rows are prune candidates; the texts stay distinct per scope.
    store.update([{ id: shared.id, text: "Shared secret plan v2" }], "owner", "shared")
    store.update([{ id: own.id, text: "Own plan v2" }], "agent", "own")
    const server = serverFor(dir)
    const cookie = await login(server)
    expect((await putSettings(server, cookie, { sharedMemory: false })).status).toBe(200)
    return { dir, server, sharedID: shared.id, ownID: own.id }
  }

  it("refuses update and delete of a non-own id while sharing is off", async () => {
    const { server, sharedID, ownID } = await gatedServer()
    const update = await post(server, {
      op: "update", updates: [{ id: sharedID, text: "hijacked" }], actor: "agent",
    } satisfies MemoryOp)
    expect(update.status).toBe(400)
    expect((await json<MemoryOpResult>(update)).error).toContain("not available")
    const remove = await post(server, {
      op: "delete", ids: [sharedID], reason: "cleanup", actor: "agent",
    } satisfies MemoryOp)
    expect(remove.status).toBe(400)
    // Own notes stay editable through the same route.
    const ownUpdate = await post(server, {
      op: "update", updates: [{ id: ownID, text: "Own plan v3" }], actor: "agent",
    } satisfies MemoryOp)
    expect(ownUpdate.status).toBe(200)
  })

  it("filters prune candidates to own notes and refuses an apply while sharing is off", async () => {
    const { dir, server } = await gatedServer()
    const preview = await post(server, {
      op: "prune", dryRun: true, superseded: true, actor: "agent",
    } satisfies MemoryOp)
    expect(preview.status).toBe(200)
    const candidates = (await json<MemoryOpResult>(preview)).candidates ?? []
    expect(candidates.some((row) => row.text.includes("Own plan"))).toBe(true)
    expect(candidates.some((row) => row.text.includes("Shared secret plan"))).toBe(false)

    const applied = await post(server, {
      op: "prune", dryRun: false, superseded: true, actor: "agent",
    } satisfies MemoryOp)
    expect(applied.status).toBe(400)
    expect((await json<MemoryOpResult>(applied)).error).toContain("shared memory is off")
    // Nothing was pruned, so the shared row is still there.
    expect(
      createMemoryStore({ dir }).facts().some((fact) => fact.status === "superseded"),
    ).toBe(true)
  })
})
