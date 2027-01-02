import { describe, expect, it, vi } from "vitest"
import { login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

const path = "/api/admin/models/default"
const put = (server: ReturnType<typeof makeServer>, cookie: string, modelId: string) => server.app.request(path, {
  method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ modelId }),
})

describe("admin default model", () => {
  it("keeps this route admin-only and validates the selected model", async () => {
    const server = makeServer()
    const getAdminDefaultModel = vi.fn(async () => ({ modelId: "fake/echo" }))
    const setAdminDefaultModel = vi.fn(async (modelId: string) => ({ modelId }))
    Object.assign(server.backend, { getAdminDefaultModel, setAdminDefaultModel })
    const admin = await login(server)
    server.accounts.createUser({ email: "member@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const member = await login(server, "secret-password", "member@example.test")
    expect((await server.app.request(path, { headers: { cookie: member } })).status).toBe(403)
    expect((await put(server, member, "fake/echo")).status).toBe(403)
    expect(getAdminDefaultModel).not.toHaveBeenCalled()
    expect(setAdminDefaultModel).not.toHaveBeenCalled()
    const current = await server.app.request(path, { headers: { cookie: admin } })
    expect(current.status).toBe(200)
    expect(await current.json()).toEqual({ modelId: "fake/echo" })
    expect((await put(server, admin, "unknown")).status).toBe(400)
    expect(setAdminDefaultModel).not.toHaveBeenCalled()
    const saved = await put(server, admin, "fake/echo")
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({ modelId: "fake/echo" })
    expect(setAdminDefaultModel).toHaveBeenCalledWith("fake/echo")
  })
  it("does not claim management on an unsupported backend", async () => {
    const server = makeServer()
    const admin = await login(server)
    expect((await server.app.request(path, { headers: { cookie: admin } })).status).toBe(503)
    expect((await put(server, admin, "fake/echo")).status).toBe(503)
  })
})

describe("admin model availability preview", () => {
  const previewPath = "/api/admin/models/availability/preview"
  const policy = { defaultEnabled: true, rules: [{ id: "rule-a", providerID: "fake", match: "exact", pattern: "fake/echo", action: "disable" }] }
  const post = (server: ReturnType<typeof makeServer>, cookie: string, value: unknown) => server.app.request(previewPath, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(value),
  })
  it("uses only the existing caller catalogue, rejects untrusted input and non-admins", async () => {
    const server = makeServer()
    const admin = await login(server)
    server.accounts.createUser({ email: "member@example.test", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const member = await login(server, "secret-password", "member@example.test")
    const list = vi.spyOn(server.backend, "listModels")
    expect((await post(server, member, policy)).status).toBe(403)
    expect((await post(server, admin, { ...policy, models: [{ id: "invented" }] })).status).toBe(400)
    expect(list).not.toHaveBeenCalled()
    const catalogue = await server.backend.listModels()
    const model = catalogue[0]!
    const selection = { defaultEnabled: true, rules: [{ ...policy.rules[0], providerID: model.providerID, pattern: model.id }] }
    const response = await post(server, admin, selection)
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ rows: catalogue.map((entry) => ({ providerID: entry.providerID, modelID: entry.id, enabled: !(entry.providerID === model.providerID && entry.id === model.id) })) })
    expect(await server.backend.listModels()).toEqual(catalogue) // preview does not save or filter anything
  })
  it("fails closed on oversized, duplicate or unavailable catalogues", async () => {
    const server = makeServer()
    const admin = await login(server)
    const model = (await server.backend.listModels())[0]!
    const list = vi.spyOn(server.backend, "listModels")
    list.mockResolvedValueOnce(Array.from({ length: 1_001 }, (_, index) => ({ ...model, id: `m-${index}` })))
    expect((await post(server, admin, policy)).status).toBe(422)
    list.mockResolvedValueOnce([model, model])
    expect((await post(server, admin, policy)).status).toBe(409)
    list.mockRejectedValueOnce(new Error("fixture failure"))
    expect((await post(server, admin, policy)).status).toBe(502)
  })
})
