import { describe, expect, it } from "vitest"
import { FakeBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import { FixedWindowThrottle } from "../src/throttle"
import {
  basicHeader,
  login,
  makeConfig,
  makeServer,
  testAccountStore,
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD_HASH,
} from "./helpers"

/**
 * Self-service password change (#94, slice 2): proves the current credential,
 * bumps the session epoch (every other cookie of that account dies) and
 * reissues this browser's cookie.
 */
describe("password change", () => {
  async function me(server: ReturnType<typeof makeServer>, cookie: string): Promise<number> {
    const response = await server.app.request("/api/auth/me", { headers: { cookie } })
    return response.status
  }

  async function change(
    server: ReturnType<typeof makeServer>,
    cookie: string,
    body: unknown,
  ): Promise<Response> {
    return server.app.request("/api/auth/password", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  }

  it("requires the current password and revokes every other cookie of that account", async () => {
    const server = makeServer()
    const first = await login(server)
    const second = await login(server)
    server.accounts.createUser({ email: "other@example.com", passwordHash: TEST_PASSWORD_HASH })
    const otherCookie = await login(server, "secret-password", "other@example.com")

    const wrong = await change(server, first, {
      currentPassword: "wrong-password",
      newPassword: "new-password",
    })
    expect(wrong.status).toBe(401)

    const changed = await change(server, first, {
      currentPassword: "secret-password",
      newPassword: "new-password",
    })
    expect(changed.status).toBe(204)
    const fresh = changed.headers.get("set-cookie")?.split(";")[0]
    expect(fresh).toMatch(/oc_session=/)
    // This browser stays signed in on the new epoch; the other session of the
    // same account and the old credential die; another account is untouched.
    expect(await me(server, fresh ?? "")).toBe(200)
    expect(await me(server, second)).toBe(401)
    expect(await me(server, otherCookie)).toBe(200)
    await expect(login(server, "secret-password", TEST_ADMIN_EMAIL)).rejects.toThrow()
    expect(await login(server, "new-password", TEST_ADMIN_EMAIL)).toMatch(/oc_session=/)
  })

  it("throttles repeated wrong current passwords per account", async () => {
    const server = makeServer({
      accountThrottle: new FixedWindowThrottle({ limit: 3, windowMs: 60_000 }),
    })
    const cookie = await login(server)
    server.accounts.createUser({ email: "other@example.com", passwordHash: TEST_PASSWORD_HASH })
    const otherCookie = await login(server, "secret-password", "other@example.com")

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const response = await change(server, cookie, {
        currentPassword: "wrong-password",
        newPassword: "new-password",
      })
      expect(response.status, `attempt ${attempt}`).toBe(401)
    }
    const blocked = await change(server, cookie, {
      currentPassword: "wrong-password",
      newPassword: "new-password",
    })
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0)

    // The per-account bucket is separate: the other account is not punished.
    expect(
      (await change(server, otherCookie, {
        currentPassword: "wrong-password",
        newPassword: "new-password",
      })).status,
    ).toBe(401)
  })

  it("validates the body before any bcrypt work", async () => {
    const server = makeServer()
    const cookie = await login(server)
    expect((await change(server, cookie, { newPassword: "new-password" })).status).toBe(400)
    expect(
      (await change(server, cookie, { currentPassword: "secret-password", newPassword: "short" }))
        .status,
    ).toBe(400)
  })

  it("answers 401 without a session and 404 in Basic mode", async () => {
    const server = makeServer()
    expect(
      (await server.app.request("/api/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: "a", newPassword: "new-password" }),
      })).status,
    ).toBe(401)

    const basic = makeServer({ env: { AUTH_MODE: "basic" } })
    expect(
      (await basic.app.request("/api/auth/password", {
        method: "POST",
        headers: { authorization: basicHeader(), "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: "secret-password", newPassword: "new-password" }),
      })).status,
    ).toBe(404)
  })

  it("answers 404 in header mode, where the gate has no password form", async () => {
    // Header mode has no cookie and no password: the route must answer the
    // same stable 404 as Basic mode, not a misleading 401/400.
    const uid = "uid-abc.123"
    const config = makeConfig({
      AUTH_MODE: "header",
      AUTH_IDENTITY_HEADER: "x-authentik-uid",
      AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7/32",
      AUTHENTIK_END_SESSION_URL: "https://auth.example.com/application/o/logout/",
    })
    const app = createApp({
      config,
      backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
      accountStore: testAccountStore({ externalId: uid }),
    })
    const response = await app.request(
      "/api/auth/password",
      {
        method: "POST",
        headers: { "x-authentik-uid": uid, "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: "a", newPassword: "new-password" }),
      },
      { remoteAddress: "172.18.0.7" },
    )
    expect(response.status).toBe(404)
  })
})
