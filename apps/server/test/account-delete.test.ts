import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { createAccountStore } from "../src/account-store"
import { createSessionValue } from "../src/auth"
import { createPushStore } from "../src/push-store"
import { login, makeServer, TEST_PASSWORD_HASH } from "./helpers"

/**
 * Account deletion (#94, ADR 0013): disable first, never leave an active
 * downstream principal, super-admin only, and the removed account's cookie,
 * open streams and push registrations die with it.
 */
describe("account deletion", () => {
  it("deletes a disabled account, revokes its devices and syncs the disabled state first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "openchat-account-delete-"))
    try {
      const pushStore = createPushStore({ dir })
      const provisionAccount = vi.fn(async () => undefined)
      const server = makeServer({ pushStore, provisionAccount })
      const target = server.accounts.createUser({
        email: "target@example.com",
        passwordHash: TEST_PASSWORD_HASH,
      })
      const targetCookie = await login(server, "secret-password", "target@example.com")
      const adminCookie = await login(server)
      const headers = { cookie: adminCookie, "content-type": "application/json" }
      const remove = () =>
        server.app.request(`/api/accounts/${target.id}`, { method: "DELETE", headers })

      // Never an active principal: an enabled account is refused.
      expect((await remove()).status).toBe(409)
      expect(server.accounts.findById(target.id)).toBeDefined()

      server.accounts.disable(target.id)
      // Mint a cookie for the *post-disable* epoch: it is valid except for the
      // disabled row, so the later 401 cannot be blamed on the epoch bump.
      const disabled = server.accounts.findById(target.id)
      if (!disabled) throw new Error("target missing after disable")
      const currentEpochCookie = `oc_session=${createSessionValue(
        { secret: server.config.SESSION_SECRET, ttlSeconds: server.config.SESSION_TTL_SECONDS },
        disabled,
      )}`
      expect(
        (await server.app.request("/api/auth/me", { headers: { cookie: currentEpochCookie } }))
          .status,
      ).toBe(401)
      // An unused invite is a live onboarding credential: it must not outlive
      // the account that minted it.
      const { token } = server.accounts.createInvite({ createdBy: target.id })
      pushStore.upsert(target.id, {
        endpoint: "https://push.example.com/sub",
        keys: { p256dh: "a", auth: "b" },
      })
      const deleted = await remove()
      expect(deleted.status).toBe(204)
      expect(server.accounts.findById(target.id)).toBeUndefined()
      // The row is gone on disk too, not only in the in-memory state.
      expect(createAccountStore({ dir: server.accounts.dir }).findById(target.id)).toBeUndefined()
      expect(pushStore.list(target.id)).toHaveLength(0)
      expect(server.accounts.invites().some((row) => row.createdBy === target.id)).toBe(false)
      expect(
        (await server.app.request("/api/auth/invite/accept", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, email: "new@example.com", password: "new-password" }),
        })).status,
      ).toBe(400)
      expect(provisionAccount).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: target.id, disabledAt: expect.any(String) }),
        server.principal,
      )
      // The cookie carries a now-missing account id: rejected, not resolved.
      // Both the pre-disable cookie (stale epoch too) and the post-disable
      // epoch cookie (only the missing row can explain it now) are 401.
      expect(
        (await server.app.request("/api/auth/me", { headers: { cookie: targetCookie } })).status,
      ).toBe(401)
      expect(
        (await server.app.request("/api/auth/me", { headers: { cookie: currentEpochCookie } }))
          .status,
      ).toBe(401)
      // A second delete is a plain 404, not a silent success.
      expect((await remove()).status).toBe(404)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("refuses self-deletion and an unknown id", async () => {
    const server = makeServer()
    const self = server.accounts.users().find((user) => user.role === "super-admin")
    const cookie = await login(server)
    const headers = { cookie, "content-type": "application/json" }

    expect(
      (await server.app.request(`/api/accounts/${self?.id}`, { method: "DELETE", headers })).status,
    ).toBe(409)
    expect(
      (await server.app.request("/api/accounts/u_missing", { method: "DELETE", headers })).status,
    ).toBe(404)
    expect(server.accounts.findById(self?.id ?? "")).toBeDefined()
  })

  it("triggers the Hans mirror after deleting an account", async () => {
    const reconcileAccounts = vi.fn(async () => undefined)
    const server = makeServer({ reconcileAccounts })
    const target = server.accounts.createUser({
      email: "mirror@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    server.accounts.disable(target.id)
    const cookie = await login(server)
    expect(reconcileAccounts).not.toHaveBeenCalled()

    const response = await server.app.request(`/api/accounts/${target.id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
    })
    expect(response.status).toBe(204)
    // The route fires the runtime mirror after the committed delete; the
    // trigger is fire-and-forget, so wait for the call itself.
    await vi.waitFor(() => expect(reconcileAccounts).toHaveBeenCalledTimes(1))
  })

  it("keeps the row when the downstream provision fails and never echoes it", async () => {
    const provisionAccount = vi.fn(async () => undefined)
    const server = makeServer({ provisionAccount })
    const target = server.accounts.createUser({
      email: "target@example.com",
      passwordHash: TEST_PASSWORD_HASH,
    })
    server.accounts.disable(target.id)
    const cookie = await login(server)
    provisionAccount.mockRejectedValueOnce(new Error("upstream-secret"))

    const response = await server.app.request(`/api/accounts/${target.id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
    })
    expect(response.status).toBe(503)
    expect(server.accounts.findById(target.id)).toBeDefined()
    expect((await response.text()).toLowerCase()).not.toContain("upstream-secret")
  })
})
