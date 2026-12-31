import { describe, expect, it } from "vitest"
import { requireCapabilityPort } from "../src/capability-routes"
import type { SessionInfo, SessionCapabilityView } from "@openchat/contracts"
import { json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const skill = "skill:fixture-release"
const mcp = "mcp:operator:fixture-github"
function request(server: ReturnType<typeof makeServer>, cookie: string, method: string, path: string, body?: unknown) {
  return server.app.request(path, { method, headers: { cookie, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
}

describe("owner-native capability routes", () => {
  it("fails closed for multi-account Hans without forwarded identity", () => {
    const server = makeServer()
    expect(() => requireCapabilityPort({ ...server.config, BACKEND_MODE: "hans", AUTH_MODE: "session", HANS_SSO_HEADER: "" }, server.backend)).toThrow("per-account Hans identity")
  })
  it("creates selection before any prompt; two sessions and accounts remain isolated", async () => {
    const server = makeServer()
    const alice = await login(server)
    server.accounts.createUser({ email: "bob@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const bob = await login(server, "secret-password", "bob@example.test")
    const create = { version: 1, activate: [skill, mcp], suppress: [] }
    const a = await json<SessionInfo>(await request(server, alice, "POST", "/api/sessions", { title: "A", capabilities: create }))
    expect(a.capabilities).toEqual({ version: 1, revision: 1 })
    const b = await json<SessionInfo>(await request(server, alice, "POST", "/api/sessions", { title: "B" }))
    expect(b.capabilities).toBeUndefined()
    const route = (id: string) => `/api/sessions/${id}/capabilities`
    const view = async (id: string) => json<SessionCapabilityView>(await request(server, alice, "GET", route(id)))
    expect((await view(a.id)).catalog.filter((row) => row.active).map((row) => row.metadata.id)).toEqual([skill, mcp])
    expect((await view(b.id)).mode).toBe("legacy")
    expect((await request(server, bob, "GET", route(a.id))).status).toBe(404)
    expect((await request(server, bob, "PATCH", route(a.id), { version: 1, expectedRevision: 1, activate: [], suppress: [mcp] })).status).toBe(404)
    const update = { version: 1, expectedRevision: 1, activate: [], suppress: [mcp] }
    expect(await json(await request(server, alice, "PATCH", route(a.id), update))).toEqual({ version: 1, revision: 2 })
    expect((await request(server, alice, "PATCH", route(a.id), update)).status).toBe(409)
    const after = await view(a.id)
    expect(after.catalog.find((row) => row.metadata.id === mcp)).toMatchObject({ active: false, override: "suppress" })
    expect(after.catalog.find((row) => row.metadata.id === skill)?.active).toBe(true)
    expect((await view(b.id)).revision).toBeNull()
    // Ordinary session reads preserve their original projection.
    expect((await json<SessionInfo[]>(await request(server, alice, "GET", "/api/sessions"))).every((item) => item.capabilities === undefined)).toBe(true)
    expect((await request(server, "", "GET", "/api/capabilities")).status).toBe(401)
  })

  it("rejects duplicate choices, untrusted root, unknown ids and mixed PATCH without partial create", async () => {
    const server = makeServer()
    const cookie = await login(server)
    for (const capabilities of [
      { version: 1, activate: [skill], suppress: [skill] },
      { version: 1, activate: [], suppress: [], workspaceRoot: "other/owner" },
      { version: 1, activate: ["mcp:operator:missing"], suppress: [] },
    ]) {
      expect((await request(server, cookie, "POST", "/api/sessions", { capabilities })).status).toBe(400)
    }
    expect(await json(await request(server, cookie, "GET", "/api/sessions"))).toEqual([])
    const { id } = await json<SessionInfo>(await request(server, cookie, "POST", "/api/sessions", {}))
    expect((await request(server, cookie, "PATCH", `/api/sessions/${id}`, { title: "ignored", capabilities: { version: 1 } })).status).toBe(400)
    const endpoint = `/api/sessions/${id}/capabilities`
    expect((await request(server, cookie, "PATCH", endpoint, { version: 1, activate: [], suppress: [] })).status).toBe(400)
    expect(await json(await request(server, cookie, "PATCH", endpoint, { version: 1, expectedRevision: null, activate: [skill], suppress: [] }))).toEqual({ version: 1, revision: 1 })
  })
})
