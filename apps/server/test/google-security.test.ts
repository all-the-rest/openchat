import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { callback, getStatus, post, startFlow } from "./google-test-harness"
import { json, login, makeServer } from "./helpers"

/**
 * Step-4 security pins for the Google connect BFF surface (F1–F3, F5):
 * the unauthenticated callback bounce, the fake-only relative login URL,
 * `redirect_uri` origin enforcement, cookie attributes, and the fixed
 * outcome vocabulary. Happy-path shapes live in `google.test.ts`.
 */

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

  it("accepts a default-port spelling of the expected origin (N2)", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const url = googleAuthUrl({ redirectUri: "http://localhost:80/api/auth/google/callback" })
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({ url })
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(200)
    expect(await json<{ url: string }>(response)).toEqual({ url })
  })

  it("accepts an X-Forwarded-Host origin under TRUST_PROXY (N2)", async () => {
    const server = makeServer({ env: { TRUST_PROXY: "1" } })
    const cookie = await login(server)
    const url = googleAuthUrl({ redirectUri: "http://app.example.test/api/auth/google/callback" })
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({ url })
    const response = await server.app.request("/api/auth/google/login-url", {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "x-forwarded-host": "app.example.test",
      },
      body: "{}",
    })
    expect(response.status).toBe(200)
    expect(await json<{ url: string }>(response)).toEqual({ url })
  })

  it("ignores spoofed forwarded headers when TRUST_PROXY is off (N2)", async () => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({
      url: googleAuthUrl({ redirectUri: "https://evil.example/api/auth/google/callback" }),
    })
    const response = await server.app.request("/api/auth/google/login-url", {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "https",
      },
      body: "{}",
    })
    expect(response.status).toBe(502)
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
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
    [
      "a duplicate redirect_uri parameter",
      `https://accounts.google.com/o/oauth2/v2/auth?client_id=test-client&response_type=code&scope=openid&state=state-state-1234&redirect_uri=${encodeURIComponent("http://localhost/api/auth/google/callback")}&redirect_uri=${encodeURIComponent("http://localhost/api/auth/google/callback")}`,
    ],
    [
      "a redirect_uri carrying a query",
      googleAuthUrl({ redirectUri: "http://localhost/api/auth/google/callback?next=/apps" }),
    ],
    [
      "a redirect_uri carrying a fragment",
      googleAuthUrl({ redirectUri: "http://localhost/api/auth/google/callback#frag" }),
    ],
    [
      "a trailing-slash redirect_uri pathname",
      googleAuthUrl({ redirectUri: "http://localhost/api/auth/google/callback/" }),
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
    // The bounce carries the pair in its Location: never cache it, never
    // leak it via Referer to the next request (N2).
    expect(bounced.headers.get("cache-control")).toBe("no-store")
    expect(bounced.headers.get("referrer-policy")).toBe("no-referrer")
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

  it("answers an unauthenticated POST callback with the JSON 401, never the bounce (N2)", async () => {
    const server = makeServer()
    const response = await server.app.request(
      "/api/auth/google/callback?code=fake-code-1&state=fake-state-1",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    )
    expect(response.status).toBe(401)
    expect(response.headers.get("location")).toBeNull()
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "unauthorized" },
    })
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
