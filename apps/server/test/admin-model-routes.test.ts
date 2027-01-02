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
  it("rejects known unconfigured and ambiguous models without setting the host default", async () => {
    const server = makeServer()
    const model = (await server.backend.listModels()).find((row) => row.id === "fake/echo")!
    const listModels = vi.spyOn(server.backend, "listModels")
    const setAdminDefaultModel = vi.fn(async (modelId: string) => ({ modelId }))
    Object.assign(server.backend, { setAdminDefaultModel })
    const admin = await login(server)
    listModels.mockResolvedValueOnce([{ ...model, configured: false }])
    const unavailable = await put(server, admin, model.id)
    expect(unavailable.status).toBe(400)
    listModels.mockResolvedValueOnce([model, { ...model }])
    expect((await put(server, admin, model.id)).status).toBe(400)
    expect(setAdminDefaultModel).not.toHaveBeenCalled()
    listModels.mockResolvedValueOnce([{ ...model, configured: true }])
    expect((await put(server, admin, model.id)).status).toBe(200)
    expect(setAdminDefaultModel).toHaveBeenCalledOnce()
  })
  it("does not claim management on an unsupported backend", async () => {
    const server = makeServer()
    const admin = await login(server)
    expect((await server.app.request(path, { headers: { cookie: admin } })).status).toBe(503)
    expect((await put(server, admin, "fake/echo")).status).toBe(503)
  })
})
