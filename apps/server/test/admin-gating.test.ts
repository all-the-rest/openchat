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
})
