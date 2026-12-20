import { describe, expect, it } from "vitest"
import { json, login, makeServer } from "./helpers"

/** CODE_SURFACE_ENABLED=off must hide and refuse Code even with a host. */
describe("restricted surfaces", () => {
  it("offers chat only when CODE_SURFACE_ENABLED is off, even with a Code host", async () => {
    const server = makeServer({ env: { CODE_SURFACE_ENABLED: "false", CODE_HOST_ORIGIN: "https://code.example.test" } })
    const cookie = await login(server)
    const response = await server.app.request("/api/info", { headers: { cookie } })
    const body = await json<{ code: { offered: boolean; configured: boolean } }>(response)
    expect(body.code).toMatchObject({ offered: false, configured: false })
    // The code routes refuse as well, not only the UI.
    const ticket = await server.app.request("/api/code/ticket", { headers: { cookie } })
    expect(ticket.status).toBe(404)
    // Status never probes the host while the surface is disabled.
    const status = await server.app.request("/api/code/status", { headers: { cookie } })
    expect(status.status).toBe(200)
    expect(await json(status)).toMatchObject({
      configured: false,
      reachable: false,
      matches: false,
    })
  })
})
