import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ProjectPresetResponse } from "@openchat/contracts"
import { ProjectPresetStore } from "../src/project-preset-store"
import { json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const endpoint = "/api/project-capability-preset"
const skill = "skill:fixture-release"
const mcp = "mcp:operator:fixture-github"
const preset = { version: 1 as const, activate: [skill], suppress: [mcp] }
const roots: string[] = []
function temporary() {
  const root = mkdtempSync(join(tmpdir(), "openchat-preset-"))
  roots.push(root)
  return root
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true }) })
function req(server: ReturnType<typeof makeServer>, cookie: string, method = "GET", body?: unknown) {
  return server.app.request(endpoint, { method, headers: { cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
}
function deletion(server: ReturnType<typeof makeServer>, cookie: string) {
  return server.app.request("/api/data/delete", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ confirm: "DELETE" }) })
}
function setup() {
  const root = temporary()
  const workspace = join(root, "workspace")
  const env = { ACCOUNT_STORE_DIR: root, WORKSPACE_DIR: workspace }
  const server = makeServer({ env })
  const storage = new ProjectPresetStore(join(root, "project-presets"), workspace)
  return { root, workspace, env, server, storage }
}
function createBob(server: ReturnType<typeof makeServer>) {
  return server.accounts.createUser({ email: "bob@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
}

describe("configured-workspace project preset metadata", () => {
  it("persists across BFF restart, isolates authenticated accounts and rejects stale writes", async () => {
    const { env, server } = setup()
    const alice = await login(server)
    createBob(server)
    const bob = await login(server, "secret-password", "bob@example.test")
    expect((await req(server, "")).status).toBe(401)
    const result = await req(server, alice, "PUT", { expectedRevision: null, preset })
    expect(result.headers.get("cache-control")).toBe("no-store")
    const saved = await json<ProjectPresetResponse>(result)
    expect(saved).toMatchObject({ preset, unavailable: 0 })
    expect(saved.revision).not.toBeNull()
    expect(await json(await req(server, bob))).toEqual({ revision: null, preset: null, unavailable: 0 })
    expect((await req(server, bob, "PUT", { expectedRevision: saved.revision, preset })).status).toBe(409)
    const restarted = makeServer({ env, accountStore: server.accounts })
    expect(await json(await req(restarted, await login(restarted)))).toEqual(saved)
    expect((await req(server, alice, "PUT", { expectedRevision: null, preset: null })).status).toBe(409)
    const clear = await json<ProjectPresetResponse>(await req(server, alice, "PUT", { expectedRevision: saved.revision, preset: null }))
    expect(clear.preset).toBeNull()
    expect(clear.revision).not.toBe(saved.revision)
    expect((await req(server, alice, "PUT", { expectedRevision: saved.revision, preset })).status).toBe(409)
  })

  it("validates catalogue on read/write, omits revoked IDs, rejects client scope and never applies to chats", async () => {
    const { server } = setup()
    const cookie = await login(server)
    expect((await req(server, cookie, "PUT", { expectedRevision: null, preset, owner: "bob" })).status).toBe(400)
    expect((await req(server, cookie, "PUT", { expectedRevision: null, preset: { version: 1, activate: Array.from({ length: 129 }, (_, index) => "skill:choice-" + index), suppress: [] } })).status).toBe(400)
    expect((await req(server, cookie, "PUT", { expectedRevision: null, preset: { ...preset, activate: ["mcp:operator:missing"] } })).status).toBe(400)
    expect(await json(await req(server, cookie))).toEqual({ revision: null, preset: null, unavailable: 0 })
    const saved = await json<ProjectPresetResponse>(await req(server, cookie, "PUT", { expectedRevision: null, preset }))
    expect(await json(await server.app.request("/api/sessions", { headers: { cookie } }))).toEqual([])
    const registry = await server.backend.capabilities!.registry()
    vi.spyOn(server.backend.capabilities!, "registry").mockResolvedValue({ ...registry, catalog: registry.catalog.filter(row => row.metadata.id !== mcp) })
    expect(await json(await req(server, cookie))).toEqual({ revision: saved.revision, preset: { version: 1, activate: [skill], suppress: [] }, unavailable: 1 })
    expect((await req(server, cookie, "PUT", { expectedRevision: saved.revision, preset })).status).toBe(400)
  })

  it("existing delete-all route removes only its authenticated account's presets", async () => {
    const { server } = setup()
    const alice = await login(server)
    createBob(server)
    const bob = await login(server, "secret-password", "bob@example.test")
    const savedAlice = await json(await req(server, alice, "PUT", { expectedRevision: null, preset }))
    expect((await req(server, bob, "PUT", { expectedRevision: null, preset })).status).toBe(200)
    expect((await deletion(server, bob)).status).toBe(200)
    expect(await json(await req(server, bob))).toEqual({ revision: null, preset: null, unavailable: 0 })
    expect(await json(await req(server, alice))).toEqual(savedAlice)
  })

  it("permanent deletion removes disabled account metadata and blocks stale cookies", async () => {
    const { server, storage } = setup()
    const alice = await login(server)
    const account = createBob(server)
    const bob = await login(server, "secret-password", "bob@example.test")
    const savedAlice = await json(await req(server, alice, "PUT", { expectedRevision: null, preset }))
    expect((await req(server, bob, "PUT", { expectedRevision: null, preset })).status).toBe(200)
    expect(storage.get(account.id).preset).toEqual(preset)
    server.accounts.disable(account.id)
    const removed = await server.app.request(`/api/accounts/${account.id}`, { method: "DELETE", headers: { cookie: alice, "content-type": "application/json" } })
    expect(removed.status).toBe(204)
    expect(storage.get(account.id)).toEqual({ revision: null, preset: null })
    expect((await req(server, bob, "PUT", { expectedRevision: null, preset })).status).toBe(401)
    expect(await json(await req(server, alice))).toEqual(savedAlice)
  })

  it.each([false, true])("rejects a pending save after disablement, even if reenabled (%s)", async reenable => {
    const { server, storage } = setup()
    const account = createBob(server)
    const bob = await login(server, "secret-password", "bob@example.test")
    const registry = await server.backend.capabilities!.registry()
    let finish!: (value: typeof registry) => void
    const spy = vi.spyOn(server.backend.capabilities!, "registry").mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const saving = req(server, bob, "PUT", { expectedRevision: null, preset })
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    server.accounts.disable(account.id)
    if (reenable) server.accounts.enable(account.id)
    finish(registry)
    expect((await saving).status).toBe(401)
    expect(storage.get(account.id)).toEqual({ revision: null, preset: null })
  })

  it("delete-all fences in-flight first PUT with null revision", async () => {
    const { server, storage } = setup()
    const account = createBob(server)
    const bob = await login(server, "secret-password", "bob@example.test")
    const registry = await server.backend.capabilities!.registry()
    let finish!: (value: typeof registry) => void
    const spy = vi.spyOn(server.backend.capabilities!, "registry").mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const saving = req(server, bob, "PUT", { expectedRevision: null, preset })
    await vi.waitFor(() => expect(spy).toHaveBeenCalled())
    expect((await deletion(server, bob)).status).toBe(200)
    finish(registry)
    expect((await saving).status).toBe(409)
    expect(storage.get(account.id)).toEqual({ revision: null, preset: null })
    expect((await req(server, bob, "PUT", { expectedRevision: null, preset })).status).toBe(200)
  })

  it("clears all workspace metadata for one account only", () => {
    const root = temporary()
    const one = new ProjectPresetStore(root, "/first")
    const two = new ProjectPresetStore(root, "/second")
    one.update("alice", null, preset)
    one.update("bob", null, preset)
    two.update("alice", null, preset)
    one.clearPrincipal("alice")
    expect(one.get("alice")).toEqual({ revision: null, preset: null })
    expect(two.get("alice")).toEqual({ revision: null, preset: null })
    expect(one.get("bob").preset).toEqual(preset)
  })
})
