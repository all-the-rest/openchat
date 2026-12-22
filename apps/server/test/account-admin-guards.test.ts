import { describe, expect, it } from "vitest"
import { login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

/**
 * Server-side guards of the account administration API (#94, ADR 0013): a
 * regular user is refused on every admin route even when calling it directly,
 * and a super-admin cannot change their own role.
 */
describe("account administration guards", () => {
  it("refuses a regular user on every account admin route", async () => {
    const server = makeServer()
    const member = server.accounts.createUser({
      email: "member@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "user",
    })
    const cookie = await login(server, "secret-password", "member@example.com")
    const headers = { cookie, "content-type": "application/json" }

    const calls: Array<[string, RequestInit]> = [
      ["/api/accounts", { headers }],
      ["/api/accounts/invites", { method: "POST", headers, body: "{}" }],
      [`/api/accounts/${member.id}/role`, { method: "PATCH", headers, body: JSON.stringify({ role: "admin" }) }],
      [`/api/accounts/${member.id}/disabled`, { method: "PATCH", headers, body: JSON.stringify({ disabled: true }) }],
      [`/api/accounts/${member.id}`, { method: "DELETE", headers }],
    ]
    for (const [path, init] of calls) {
      expect((await server.app.request(path, init)).status, path).toBe(403)
    }
    // Nothing changed and no invite was minted.
    expect(server.accounts.findById(member.id)?.role).toBe("user")
    expect(server.accounts.findById(member.id)?.disabledAt).toBeUndefined()
    expect(server.accounts.invites()).toHaveLength(0)
  })

  it("refuses an admin assigning roles or deleting accounts", async () => {
    const server = makeServer()
    server.accounts.createUser({
      email: "delegated@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "admin",
    })
    const target = server.accounts.createUser({
      email: "target@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    const cookie = await login(server, "secret-password", "delegated@example.com")
    const headers = { cookie, "content-type": "application/json" }

    expect(
      (await server.app.request(`/api/accounts/${target.id}/role`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ role: "admin" }),
      })).status,
    ).toBe(403)
    // Delete is super-admin only; a disabled target does not change that.
    server.accounts.disable(target.id)
    expect(
      (await server.app.request(`/api/accounts/${target.id}`, { method: "DELETE", headers })).status,
    ).toBe(403)
    expect(server.accounts.findById(target.id)).toBeDefined()
  })

  it("refuses changing your own role even with another super-admin", async () => {
    const server = makeServer()
    server.accounts.createUser({
      email: "second-super@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    const self = server.accounts.users().find((user) => user.role === "super-admin")
    if (!self) throw new Error("bootstrap super-admin missing")
    const cookie = await login(server)

    const response = await server.app.request(`/api/accounts/${self.id}/role`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    })
    expect(response.status).toBe(409)
    expect(server.accounts.findById(self.id)?.role).toBe("super-admin")
  })
})
