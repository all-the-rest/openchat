import { describe, expect, it, vi } from "vitest"
import { json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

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

  it("refuses a super-admin's own role change", async () => {
    const server = makeServer()
    const self = server.accounts.users().find((user) => user.role === "super-admin")
    const cookie = await login(server)
    const response = await server.app.request(`/api/accounts/${self?.id}/role`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    })
    // Own-account guard, not the last-super-admin count: the same answer
    // holds with a second super-admin. The last-role branch is covered by
    // "counts only enabled super-admins..." below.
    expect(response.status).toBe(409)
    expect(server.accounts.findById(self?.id ?? "")?.role).toBe("super-admin")
  })

  it("serializes concurrent demotions so the last super-admin survives", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    // Login also provisions; only the admin mutations park on the gate.
    let armed = false
    const provisionAccount = vi.fn(async () => {
      if (armed) await gate
    })
    const server = makeServer({ provisionAccount })
    const secondSuper = server.accounts.createUser({
      email: "second-super@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    const actor = server.accounts
      .users()
      .find((user) => user.role === "super-admin" && user.id !== secondSuper.id)
    if (!actor) throw new Error("bootstrap super-admin missing")
    const actorCookie = await login(server)
    const secondCookie = await login(server, "secret-password", "second-super@example.com")
    armed = true
    const callsAfterLogin = provisionAccount.mock.calls.length
    const demote = (cookie: string, id: string) =>
      server.app.request(`/api/accounts/${id}/role`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ role: "admin" }),
      })

    // Each actor demotes the other: both pass the "two super-admins" guard
    // before either commits. Without serialization both would commit and leave
    // zero; the queue makes the second re-read its demoted actor and refuse.
    const first = demote(actorCookie, secondSuper.id)
    await vi.waitFor(
      () => expect(provisionAccount).toHaveBeenCalledTimes(callsAfterLogin + 1),
      { timeout: 15_000 },
    )
    const second = demote(secondCookie, actor.id)
    release()

    expect((await first).status).toBe(200)
    expect((await second).status).toBe(403)
    expect(
      server.accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt),
    ).toHaveLength(1)
  })

  it("re-checks the actor's role for a queued disable", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let armed = false
    const provisionAccount = vi.fn(async () => {
      if (armed) await gate
    })
    const server = makeServer({ provisionAccount })
    const secondSuper = server.accounts.createUser({
      email: "second-super@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    const x = server.accounts.createUser({ email: "x@example.com", passwordHash: TEST_PASSWORD_HASH })
    const y = server.accounts.createUser({ email: "y@example.com", passwordHash: TEST_PASSWORD_HASH })
    const actorCookie = await login(server)
    const secondCookie = await login(server, "secret-password", "second-super@example.com")
    const actor = server.accounts.users().find((user) => user.role === "super-admin" && user.id !== secondSuper.id)
    if (!actor) throw new Error("bootstrap super-admin missing")
    armed = true
    const callsAfterLogin = provisionAccount.mock.calls.length
    const headers = { cookie: actorCookie, "content-type": "application/json" }
    const setDisabled = (id: string, disabled: boolean) =>
      server.app.request(`/api/accounts/${id}/disabled`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ disabled }),
      })

    // The first disable parks inside the awaited provision while holding the
    // admin queue; the demotion by the other super-admin and the second
    // disable queue behind it. The second disable passed the outer admin gate
    // while the actor was still a super-admin, so only the in-queue re-read
    // can refuse it.
    const first = setDisabled(x.id, true)
    await vi.waitFor(
      () => expect(provisionAccount).toHaveBeenCalledTimes(callsAfterLogin + 1),
      { timeout: 15_000 },
    )
    const demote = server.app.request(`/api/accounts/${actor.id}/role`, {
      method: "PATCH",
      headers: { cookie: secondCookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "user" }),
    })
    const second = setDisabled(y.id, true)
    release()

    expect((await first).status).toBe(200)
    expect((await demote).status).toBe(200)
    expect((await second).status).toBe(403)
    expect(server.accounts.findById(y.id)?.disabledAt).toBeUndefined()
  })

  it("gates the shared apps and Google resources", async () => {
    const { server, cookie } = await cookieFor("user")
    const headers = { cookie, "content-type": "application/json" }

    const connect = await server.app.request("/api/apps/mail/connect", { method: "POST", headers })
    expect(connect.status).toBe(403)

    const googleStatus = await server.app.request("/api/auth/google/status", { headers })
    expect(googleStatus.status).toBe(403)
    const googleDisconnect = await server.app.request("/api/auth/google/disconnect", {
      method: "POST",
      headers,
    })
    expect(googleDisconnect.status).toBe(403)
  })

  it("clears a disabled account's push subscriptions and event hub", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const { createPushStore } = await import("../src/push-store")
    const dir = mkdtempSync(join(tmpdir(), "openchat-push-revoke-"))
    try {
      const pushStore = createPushStore({ dir })
      const server = makeServer({ pushStore })
      const target = server.accounts.createUser({
        email: "revoke@example.com",
        passwordHash: TEST_PASSWORD_HASH,
      })
      pushStore.upsert(target.id, {
        endpoint: "https://push.example.com/sub",
        keys: { p256dh: "a", auth: "b" },
      })
      const cookie = await login(server)

      const response = await server.app.request(`/api/accounts/${target.id}/disabled`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ disabled: true }),
      })
      expect(response.status).toBe(200)
      expect(pushStore.list(target.id)).toHaveLength(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("counts only enabled super-admins when protecting the last role authority", async () => {
    const server = makeServer()
    const second = server.accounts.createUser({
      email: "disabled-super@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "super-admin",
    })
    server.accounts.disable(second.id)
    const cookie = await login(server)
    // The actor is the only ENABLED super-admin. Demoting the disabled one
    // must still be refused: counting it would read two and allow the write.
    const response = await server.app.request(`/api/accounts/${second.id}/role`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    })
    expect(response.status).toBe(409)
    expect(server.accounts.findById(second.id)?.role).toBe("super-admin")
  })

  it("synchronizes role and disabled changes before committing the BFF state", async () => {
    const provisionAccount = vi.fn(async () => undefined)
    const server = makeServer({ provisionAccount })
    const target = server.accounts.createUser({
      email: "sync-target@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    const cookie = await login(server)

    const roleResponse = await server.app.request(`/api/accounts/${target.id}/role`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ role: "admin" }),
    })
    expect(roleResponse.status).toBe(200)
    expect(provisionAccount).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: target.id, role: "admin" }),
      server.principal,
    )

    provisionAccount.mockRejectedValueOnce(new Error("upstream-secret"))
    const failedDisable = await server.app.request(`/api/accounts/${target.id}/disabled`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ disabled: true }),
    })
    expect(failedDisable.status).toBe(503)
    expect(server.accounts.findById(target.id)?.disabledAt).toBeUndefined()
    expect((await failedDisable.text()).toLowerCase()).not.toContain("upstream-secret")

    const disabled = await server.app.request(`/api/accounts/${target.id}/disabled`, {
      method: "PATCH",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ disabled: true }),
    })
    expect(disabled.status).toBe(200)
    expect(server.accounts.findById(target.id)?.disabledAt).toBeTruthy()
    expect(provisionAccount).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: target.id, role: "admin", disabledAt: expect.any(String) }),
      server.principal,
    )
  })

  it("lists accounts without credentials and lets admins only reach regular users", async () => {
    const server = makeServer()
    const member = server.accounts.createUser({
      email: "member@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    const secondAdmin = server.accounts.createUser({
      email: "admin2@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "admin",
    })
    const thirdAdmin = server.accounts.createUser({
      email: "admin3@example.com",
      passwordHash: TEST_PASSWORD_HASH,
      role: "admin",
    })
    const superCookie = await login(server)
    const adminCookie = await login(server, "secret-password", "admin2@example.com")
    const memberCookie = await login(server, "secret-password", "member@example.com")
    const setDisabled = (cookie: string, id: string, disabled: boolean) =>
      server.app.request(`/api/accounts/${id}/disabled`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ disabled }),
      })

    const list = await server.app.request("/api/accounts", { headers: { cookie: adminCookie } })
    expect(list.status).toBe(200)
    const body = await json<{ accounts: Array<Record<string, unknown>> }>(list)
    expect(body.accounts).toHaveLength(4)
    for (const row of body.accounts) {
      expect(row).not.toHaveProperty("passwordHash")
      expect(row).not.toHaveProperty("sessionEpoch")
    }

    expect((await setDisabled(adminCookie, member.id, true)).status).toBe(200)
    // The disabled account's live cookie dies with the next request...
    expect(
      (await server.app.request("/api/auth/me", { headers: { cookie: memberCookie } })).status,
    ).toBe(401)
    // ...and a fresh login is refused as well.
    await expect(login(server, "secret-password", "member@example.com")).rejects.toThrow()

    // An admin may not administer another admin or a super-admin.
    expect((await setDisabled(adminCookie, thirdAdmin.id, true)).status).toBe(403)
    const superAdmin = server.accounts.users().find((user) => user.role === "super-admin")
    expect((await setDisabled(adminCookie, superAdmin?.id ?? "", true)).status).toBe(403)
    // A super-admin may.
    expect((await setDisabled(superCookie, thirdAdmin.id, true)).status).toBe(200)
    // Nobody changes their own account.
    expect((await setDisabled(superCookie, superAdmin?.id ?? "", true)).status).toBe(409)
    expect((await setDisabled(adminCookie, secondAdmin.id, true)).status).toBe(409)

    // Re-enabling restores the login.
    expect((await setDisabled(superCookie, member.id, false)).status).toBe(200)
    expect(await login(server, "secret-password", "member@example.com")).toMatch(/oc_session=/)

    // Bad input is refused before the store is touched.
    expect(
      (await server.app.request(`/api/accounts/${member.id}/disabled`, {
        method: "PATCH",
        headers: { cookie: superCookie, "content-type": "application/json" },
        body: JSON.stringify({ disabled: "yes" }),
      })).status,
    ).toBe(400)
    expect((await setDisabled(superCookie, "u_missing", true)).status).toBe(404)
  })
})
