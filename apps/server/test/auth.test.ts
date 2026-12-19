import { describe, expect, it } from "vitest"
import { basicHeader, json, login, makeServer, testAccountStore } from "./helpers"
import { SERVER_VERSION, createApp } from "../src/app"
import { makeConfig } from "./helpers"
import { FakeBackend } from "@openchat/opencode"

/** The bootstrap admin the test helper creates (derived from OPENCHAT_USER). */
const EMAIL = "owner@localhost"

describe("healthz", () => {
  it("is public", async () => {
    const server = makeServer()
    const response = await server.app.request("/healthz")
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({
      ok: true,
      mode: "fake",
      version: SERVER_VERSION,
    })
  })
})

describe("session auth", () => {
  it("logs in with email and issues a hardened cookie", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: EMAIL, password: "secret-password" }),
    })

    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({ user: EMAIL, role: "super-admin" })

    const cookie = response.headers.get("set-cookie") ?? ""
    expect(cookie).toContain("oc_session=")
    expect(cookie).toContain("HttpOnly")
    expect(cookie).toContain("SameSite=Lax")
    expect(cookie).toContain("Path=/")
    expect(cookie).toContain("Max-Age=3600")
    expect(cookie).not.toContain("Secure")
    // The cookie carries the account id, never the email or a password.
    expect(decodeURIComponent(cookie)).not.toContain(EMAIL)
    expect(decodeURIComponent(cookie)).not.toContain("secret-password")
  })

  it("ignores a client-supplied forwarded-user header", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const response = await server.app.request("/api/auth/me", {
      headers: {
        cookie,
        "X-OpenChat-User": "admin",
        "X-Authentik-Username": "admin",
      },
    })
    expect(response.status).toBe(200)
    // Identity comes from the session, never from an inbound header.
    expect(await json(response)).toEqual({ user: EMAIL, role: "super-admin" })
  })

  it("normalizes email case and surrounding spaces at login", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: " Owner@LocalHost ", password: "secret-password" }),
    })
    expect(response.status).toBe(200)
    expect(await json(response)).toEqual({ user: EMAIL, role: "super-admin" })
  })

  it("uses the __Host- name with Secure when COOKIE_SECURE=1", async () => {
    const server = makeServer({ env: { COOKIE_SECURE: "1" } })
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: EMAIL, password: "secret-password" }),
    })
    const cookie = response.headers.get("set-cookie") ?? ""
    expect(cookie.startsWith("__Host-oc_session=")).toBe(true)
    expect(cookie).toContain("Secure")
    expect(cookie).toContain("Path=/")
    expect(cookie).not.toContain("Domain")
  })

  it("ignores a stale unprefixed cookie when Secure is on", async () => {
    const server = makeServer({ env: { COOKIE_SECURE: "1" } })
    const cookie = await login(server)
    expect(cookie.startsWith("__Host-oc_session=")).toBe(true)

    // An older release or a sibling subdomain could plant this name; only the
    // active `__Host-` name may authenticate.
    const stale = cookie.replace("__Host-oc_session=", "oc_session=")
    const rejected = await server.app.request("/api/auth/me", {
      headers: { cookie: stale },
    })
    expect(rejected.status).toBe(401)

    const accepted = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(accepted.status).toBe(200)
    expect(await json(accepted)).toEqual({ user: EMAIL, role: "super-admin" })
  })

  it("returns the account email for a valid cookie and 401 without one", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const me = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(me.status).toBe(200)
    expect(await json(me)).toEqual({ user: EMAIL, role: "super-admin" })

    const anonymous = await server.app.request("/api/auth/me")
    expect(anonymous.status).toBe(401)
    expect(await json(anonymous)).toEqual({
      error: { code: "unauthorized", message: "Authentication required" },
    })
  })

  it("rejects a wrong password with the generic answer", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: EMAIL, password: "wrong" }),
    })
    expect(response.status).toBe(401)
    expect(response.headers.get("set-cookie")).toBeNull()
    expect(await json(response)).toEqual({
      error: { code: "invalid_credentials", message: "Invalid user or password" },
    })
  })

  it("rejects an unknown email with the same generic answer", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "nobody@localhost", password: "secret-password" }),
    })
    expect(response.status).toBe(401)
    expect(await json(response)).toEqual({
      error: { code: "invalid_credentials", message: "Invalid user or password" },
    })
  })

  it("rejects a login body without a user", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "secret-password" }),
    })
    expect(response.status).toBe(400)
  })

  it("rejects a tampered cookie", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const tampered = `${cookie}x`
    const response = await server.app.request("/api/auth/me", {
      headers: { cookie: tampered },
    })
    expect(response.status).toBe(401)
  })

  it("rejects the pre-account cookie format instead of reinterpreting it", async () => {
    const server = makeServer()
    const expires = Math.floor(Date.now() / 1000) + 3600
    // The old payload was `user.expires` signed with the single-credential key.
    const old = `owner.${expires}.c29tZS1vbGQtc2lnbmF0dXJl`
    const response = await server.app.request("/api/auth/me", {
      headers: { cookie: `oc_session=${old}` },
    })
    expect(response.status).toBe(401)
  })

  it("clears the cookie on logout", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const response = await server.app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    })
    expect(response.status).toBe(204)
    const cleared = response.headers.get("set-cookie") ?? ""
    expect(cleared).toContain("oc_session=;")
    expect(cleared).toContain("Max-Age=0")
  })

  it("clears the active __Host- name on a Secure deployment", async () => {
    const server = makeServer({ env: { COOKIE_SECURE: "1" } })
    const cookie = await login(server)
    const response = await server.app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    })
    expect(response.status).toBe(204)
    const cleared = response.headers.get("set-cookie") ?? ""
    expect(cleared.startsWith("__Host-oc_session=;")).toBe(true)
    expect(cleared).toContain("Secure")
    expect(cleared).not.toContain("Domain")
  })
})

/**
 * bcrypt test vector: cost 4 (kept low so the suite stays fast), password
 * `secret-password`. The `$2a$` prefix is what the predecessor stack's hash
 * uses; `$2b$` and `$2y$` are accepted too and must verify identically.
 */
const PASSWORD_HASH = "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq"

describe("bcrypt password hash", () => {
  function hashServer(variant = "2a") {
    return makeServer({
      accountStore: testAccountStore({
        passwordHash: PASSWORD_HASH.replace("$2a$", `$${variant}$`),
      }),
    })
  }

  it.each(["2a", "2b", "2y"])("logs in with a $%s$ hash and no plaintext", async (variant) => {
    const server = hashServer(variant)
    const cookie = await login(server)
    const me = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(await json(me)).toEqual({ user: EMAIL, role: "super-admin" })
  })

  it("rejects a wrong password and a wrong email with the same answer", async () => {
    const server = hashServer()
    for (const body of [
      { user: EMAIL, password: "wrong" },
      { user: "admin@localhost", password: "secret-password" },
    ]) {
      const response = await server.app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      expect(response.status).toBe(401)
      expect(await json(response)).toEqual({
        error: { code: "invalid_credentials", message: "Invalid user or password" },
      })
    }
  })
})

describe("session revocation", () => {
  /**
   * Same password as `PASSWORD_HASH`, different salt: both verify
   * `secret-password`, so a cookie rejected across the two hashes is
   * revocation, not a login that would fail anyway.
   */
  const ROTATED_PASSWORD_HASH =
    "$2b$04$OCLI8Vi2JpKJ.A60UjwIkeIuzIOf74xTTlYUIULhAuj.NO9S1mb4S"

  it("rejects a cookie minted against the previous password hash", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const accepted = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(accepted.status).toBe(200)

    const admin = server.accounts.users()[0]
    if (!admin) throw new Error("test admin missing")
    server.accounts.changePassword(admin.id, ROTATED_PASSWORD_HASH)

    const rejected = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(rejected.status).toBe(401)

    // The new password still logs in, so the 401 above is revocation.
    const fresh = await server.app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: EMAIL, password: "secret-password" }),
    })
    expect(fresh.status).toBe(200)
  })

  it("rejects a cookie when SESSION_SECRET rotates", async () => {
    const accounts = testAccountStore()
    const before = makeServer({ accountStore: accounts })
    const cookie = await login(before)
    const after = makeServer({
      accountStore: accounts,
      env: { SESSION_SECRET: "second-secret-second-secret-second-secret" },
    })
    const rejected = await after.app.request("/api/auth/me", { headers: { cookie } })
    expect(rejected.status).toBe(401)
  })

  it("keeps a copied cookie valid after logout (accepted residual)", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const logout = await server.app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    })
    expect(logout.status).toBe(204)

    // Logout is client-side only: epoch + TTL is the revocation model, so this
    // value survives until the TTL or a password change/disable.
    const replay = await server.app.request("/api/auth/me", { headers: { cookie } })
    expect(replay.status).toBe(200)
  })
})

describe("basic auth mode", () => {
  it("accepts the Authorization header and rejects its absence", async () => {
    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = createApp({
      config,
      backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
      accountStore: testAccountStore(),
    })

    const authorized = await app.request("/api/auth/me", {
      headers: { authorization: basicHeader() },
    })
    expect(authorized.status).toBe(200)
    expect(await json(authorized)).toEqual({ user: "owner" })

    const anonymous = await app.request("/api/auth/me")
    expect(anonymous.status).toBe(401)

    const wrong = await app.request("/api/auth/me", {
      headers: { authorization: basicHeader("owner", "wrong") },
    })
    expect(wrong.status).toBe(401)
  })

  it("boots without an account store (the documented rollback)", async () => {
    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = createApp({
      config,
      backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
    })

    const me = await app.request("/api/auth/me", {
      headers: { authorization: basicHeader() },
    })
    expect(me.status).toBe(200)
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: "owner", password: "secret-password" }),
    })
    expect(login.status).toBe(200)
  })

  it("does not accept a cookie instead of the header", async () => {
    const sessionServer = makeServer()
    const cookie = await login(sessionServer)

    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = createApp({
      config,
      backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
      accountStore: testAccountStore(),
    })
    const response = await app.request("/api/auth/me", { headers: { cookie } })
    expect(response.status).toBe(401)
  })

  it("logs in with the environment pair, sets no cookie and rejects a wrong pair", async () => {
    const config = makeConfig({ AUTH_MODE: "basic" })
    const app = createApp({
      config,
      backend: new FakeBackend({ delayMs: 0, workspace: config.WORKSPACE_DIR }),
      accountStore: testAccountStore(),
    })
    const attempt = (user: string, password: string) =>
      app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user, password }),
      })

    const ok = await attempt("owner", "secret-password")
    expect(ok.status).toBe(200)
    expect(await json(ok)).toEqual({ user: "owner" })
    // Basic mode is header-based: a cookie would outlive the credential.
    expect(ok.headers.get("set-cookie")).toBeNull()

    expect((await attempt("owner", "wrong")).status).toBe(401)
    expect((await attempt("someone", "secret-password")).status).toBe(401)
  })
})
