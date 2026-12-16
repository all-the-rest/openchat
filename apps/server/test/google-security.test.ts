import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import type { GoogleStatus } from "@openchat/contracts"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

/**
 * Step-4 security pins for the Google connect BFF surface (F1–F3, F5):
 * the unauthenticated callback bounce, the fake-only relative login URL,
 * `redirect_uri` origin enforcement, cookie attributes, and the fixed
 * outcome vocabulary. Happy-path shapes live in `google.test.ts`.
 */

/** POSTs one Google action with the session cookie and a JSON body. */
async function post(server: TestServer, cookie: string, path: string): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
}

function stateCookieHeader(setCookie: string | null): string {
  const pair = (setCookie ?? "").split(";")[0] ?? ""
  if (!pair.startsWith("oc_google_state=")) throw new Error(`no state cookie in ${setCookie}`)
  return pair
}

async function getStatus(server: TestServer, cookie: string): Promise<GoogleStatus> {
  const response = await server.app.request("/api/auth/google/status", {
    headers: { cookie },
  })
  expect(response.status).toBe(200)
  return json<GoogleStatus>(response)
}

/** Runs login-url and returns the fake callback path plus the state cookie pair. */
async function startFlow(
  server: TestServer,
  cookie: string,
): Promise<{ callbackPath: string; stateCookie: string }> {
  const response = await post(server, cookie, "/api/auth/google/login-url")
  expect(response.status).toBe(200)
  const { url } = await json<{ url: string }>(response)
  return { callbackPath: url, stateCookie: stateCookieHeader(response.headers.get("set-cookie")) }
}

async function callback(
  server: TestServer,
  cookie: string,
  path: string,
): Promise<Response> {
  return server.app.request(path, { headers: { cookie } })
}

/** Builds a Hans-style Google authorization URL for allowlist pins. */
function googleAuthUrl(
  overrides: { redirectUri?: string | null; state?: string } = {},
): string {
  const params = new URLSearchParams({
    client_id: "test-client",
    response_type: "code",
    scope: "openid",
    state: overrides.state ?? "state-state-1234",
  })
  const redirectUri =
    overrides.redirectUri === undefined
      ? "http://localhost/api/auth/google/callback"
      : overrides.redirectUri
  if (redirectUri !== null) params.set("redirect_uri", redirectUri)
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`
}

describe("POST /api/auth/google/login-url (security pins)", () => {
  it("sets Secure on the state cookie only when COOKIE_SECURE is on", async () => {
    const server = makeServer({ env: { COOKIE_SECURE: "1" } })
    const cookie = await login(server)
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(200)
    expect(response.headers.get("set-cookie") ?? "").toContain("; Secure")
  })

  it("requires a session and never bounces login-url to /login", async () => {
    const server = makeServer()
    const response = await post(server, "", "/api/auth/google/login-url")
    expect(response.status).toBe(401)
    expect(response.headers.get("location")).toBeNull()
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
  })

  it("accepts a Google URL whose redirect_uri points back at this origin", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const url = googleAuthUrl()
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({ url })
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(200)
    expect(await json<{ url: string }>(response)).toEqual({ url })
    expect(response.headers.get("set-cookie") ?? "").toContain(
      createHash("sha256").update("state-state-1234").digest("hex"),
    )
  })

  it("derives the expected origin from X-Forwarded-Proto under TRUST_PROXY", async () => {
    const server = makeServer({ env: { TRUST_PROXY: "1" } })
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({
      url: googleAuthUrl({ redirectUri: "https://localhost/api/auth/google/callback" }),
    })
    const response = await server.app.request("/api/auth/google/login-url", {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "x-forwarded-proto": "https",
      },
      body: "{}",
    })
    expect(response.status).toBe(200)
  })

  it.each([
    ["an evil redirect_uri host", googleAuthUrl({ redirectUri: "https://evil.example/api/auth/google/callback" })],
    ["an absent redirect_uri", googleAuthUrl({ redirectUri: null })],
    ["a trailing-dot redirect_uri host", googleAuthUrl({ redirectUri: "http://localhost./api/auth/google/callback" })],
    ["a userinfo redirect_uri", googleAuthUrl({ redirectUri: "http://localhost@evil.example/api/auth/google/callback" })],
    ["a redirect_uri on the wrong path", googleAuthUrl({ redirectUri: "http://localhost/api/auth/google/status" })],
    [
      "a state carrying an encoded newline",
      `https://accounts.google.com/o/oauth2/v2/auth?state=abc%0adef-state&redirect_uri=${encodeURIComponent("http://localhost/api/auth/google/callback")}`,
    ],
  ])("refuses a Google URL with %s (fixed 502, no cookie)", async (_label, url) => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({ url })
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(502)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "google_unavailable" },
    })
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
  })

  it("rejects a relative callback URL under hans mode (fake-only allowance)", async () => {
    const server = makeServer({ env: { BACKEND_MODE: "hans" } })
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({
      url: "/api/auth/google/callback?code=fake-code-1&state=fake-state-1",
    })
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(502)
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
  })
})

describe("GET /api/auth/google/callback (security pins)", () => {
  it("maps error+code together to denied, forwards nothing and clears the cookie", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { stateCookie } = await startFlow(server, cookie)

    const response = await callback(
      server,
      `${cookie}; ${stateCookie}`,
      "/api/auth/google/callback?error=access_denied&code=fake-code-1&state=fake-state-1",
    )

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/apps?google=error&code=denied")
    expect(response.headers.get("set-cookie") ?? "").toContain("oc_google_state=;")
    expect(exchange).not.toHaveBeenCalled()
  })

  it("bounces an unauthenticated callback to /login with `from`, then exchanges on the re-hit", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { callbackPath, stateCookie } = await startFlow(server, cookie)

    // Session expired mid-flow: no session cookie, binding cookie present.
    // The bounce preserves the callback (code+state) in `from` and must
    // NOT clear the binding cookie — a clear would break the re-hit.
    const bounced = await callback(server, stateCookie, callbackPath)
    expect(bounced.status).toBe(302)
    expect(bounced.headers.get("location")).toBe(
      `/login?from=${encodeURIComponent(callbackPath)}`,
    )
    expect(bounced.headers.get("set-cookie") ?? "").not.toContain("oc_google_state=;")
    expect(exchange).not.toHaveBeenCalled()
    expect(await getStatus(server, cookie)).toMatchObject({ state: "disconnected" })

    // After signing back in, the preserved callback exchanges (fake pair
    // is still pending) and the handled outcome clears the cookie.
    const rehit = await callback(server, `${cookie}; ${stateCookie}`, callbackPath)
    expect(rehit.status).toBe(302)
    expect(rehit.headers.get("location")).toBe("/apps?google=connected")
    expect(rehit.headers.get("set-cookie") ?? "").toContain("oc_google_state=;")
    expect(exchange).toHaveBeenCalledTimes(1)
  })

  it("keeps the 401 Basic challenge for an unauthenticated callback in basic mode", async () => {
    const server = makeServer({ env: { AUTH_MODE: "basic" } })
    const response = await server.app.request(
      "/api/auth/google/callback?code=fake-code-1&state=fake-state-1",
    )
    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="OpenChat"')
    expect(response.headers.get("location")).toBeNull()
  })

  it("rejects an oversize code without forwarding", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { stateCookie } = await startFlow(server, cookie)

    const response = await callback(
      server,
      `${cookie}; ${stateCookie}`,
      `/api/auth/google/callback?code=${"x".repeat(4097)}&state=fake-state-1`,
    )

    expect(response.headers.get("location")).toBe("/apps?google=error&code=invalid")
    expect(exchange).not.toHaveBeenCalled()
  })
})

describe("POST /api/auth/google/disconnect (security pins)", () => {
  it("requires a session and never bounces disconnect to /login", async () => {
    const server = makeServer()
    const response = await post(server, "", "/api/auth/google/disconnect")
    expect(response.status).toBe(401)
    expect(response.headers.get("location")).toBeNull()
  })
})
