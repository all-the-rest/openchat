import { describe, expect, it } from "vitest"
import { login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

/**
 * Slice C of #94: app and policy management is admin-only in the BFF, not
 * only in the UI. The helper's bootstrap account is a super-admin, so the
 * existing route tests already prove the allowed path; these cover the
 * regular-user rejection and the admin role.
 */
describe("admin gating (slice C)", () => {
  async function cookieFor(role: "admin" | "user"): Promise<{
    server: ReturnType<typeof makeServer>
    cookie: string
  }> {
    const server = makeServer()
    const email = `${role}@example.com`
    server.accounts.createUser({ email, passwordHash: TEST_PASSWORD_HASH, role })
    return { server, cookie: await login(server, "secret-password", email) }
  }

  it("rejects a regular user on app and policy management", async () => {
    const { server, cookie } = await cookieFor("user")
    const headers = { cookie, "content-type": "application/json" }

    const createApp = await server.app.request("/api/apps", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "mail", server: { type: "http", url: "http://mail:8080/mcp" } }),
    })
    expect(createApp.status).toBe(403)

    const deleteApp = await server.app.request("/api/apps/mail", { method: "DELETE", headers })
    expect(deleteApp.status).toBe(403)

    const createRule = await server.app.request("/api/rules", {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "always ask", scope: "global" }),
    })
    expect(createRule.status).toBe(403)

    const putInstructions = await server.app.request("/api/agents/build/instructions", {
      method: "PUT",
      headers,
      body: JSON.stringify({ instructions: "x" }),
    })
    expect(putInstructions.status).toBe(403)
  })

  it("lets an admin account through the same gate", async () => {
    const { server, cookie } = await cookieFor("admin")
    const response = await server.app.request("/api/agents/build/instructions", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ instructions: "x" }),
    })
    expect(response.status).toBe(200)
  })

  it("keeps reads open to a regular user", async () => {
    const { server, cookie } = await cookieFor("user")
    const response = await server.app.request("/api/rules", { headers: { cookie } })
    expect(response.status).toBe(200)
  })

  it("lets only the super-admin assign roles", async () => {
    const server = makeServer()
    const target = server.accounts.createUser({
      email: "target@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    const cookie = await login(server)
    const assign = (role: string, as: string) =>
      server.app.request(`/api/accounts/${target.id}/role`, {
        method: "PATCH",
        headers: { cookie: as, "content-type": "application/json" },
        body: JSON.stringify({ role }),
      })

    expect((await assign("admin", cookie)).status).toBe(200)
    expect(server.accounts.findById(target.id)?.role).toBe("admin")

    const adminCookie = await login(server, "secret-password", "target@example.com")
    expect((await assign("super-admin", adminCookie)).status).toBe(403)

    expect((await assign("owner", cookie)).status).toBe(400)
    expect(
      (await server.app.request("/api/accounts/u_missing/role", {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ role: "user" }),
      })).status,
    ).toBe(404)
  })

  it("never demotes the last super-admin", async () => {
    const server = makeServer()
    const last = server.accounts.users().find((user) => user.role === "super-admin")
    const cookie = await login(server)
    const response = await server.app.request(`/api/accounts/${last?.id}/role`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    })
    expect(response.status).toBe(409)
    expect(server.accounts.findById(last?.id ?? "")?.role).toBe("super-admin")
  })
})
