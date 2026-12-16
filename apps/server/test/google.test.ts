import { createHash } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { BackendError } from "@openchat/opencode"
import type { GoogleStatus } from "@openchat/contracts"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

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


describe("GET /api/auth/google/status", () => {
  it("requires a session", async () => {
    const server = makeServer()
    const response = await server.app.request("/api/auth/google/status")
    expect(response.status).toBe(401)
  })

  it("answers the disconnected fixture without secrets", async () => {
    const server = makeServer()
    const cookie = await login(server)
    expect(await getStatus(server, cookie)).toEqual({
      state: "disconnected",
      account: null,
      scopes: [],
    })
  })

  it("passes needs_auth through with account and scopes", async () => {
    const server = makeServer()
    const cookie = await login(server)
    server.backend.setGoogleStateForTest("needs_auth")
    expect(await getStatus(server, cookie)).toEqual({
      state: "needs_auth",
      account: "owner@example.com",
      scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly"],
    })
  })

  it("maps an unsupported host to the fixed 501 vocabulary", async () => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleStatus").mockRejectedValue(
      new BackendError("unsupported", "The OpenCode host has no Google connect API"),
    )
    const response = await server.app.request("/api/auth/google/status", {
      headers: { cookie },
    })
    expect(response.status).toBe(501)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "unsupported" },
    })
  })
})

describe("POST /api/auth/google/login-url", () => {
  it("returns the host URL verbatim and binds its state in a cookie hash", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(200)
    const { url } = await json<{ url: string }>(response)
    expect(url).toBe("/api/auth/google/callback?code=fake-code-1&state=fake-state-1")

    const setCookie = response.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("oc_google_state=")
    expect(setCookie).toContain("HttpOnly")
    expect(setCookie).toContain("Path=/api/auth/google/callback")
    expect(setCookie).toContain("SameSite=Lax")
    expect(setCookie).toContain("Max-Age=600")
    // Secure follows COOKIE_SECURE only (off in the default test env).
    expect(setCookie).not.toContain("; Secure")
    // The cookie carries sha256(state), never the state Hans/Google issued.
    expect(setCookie).not.toContain("fake-state-1")
    expect(setCookie).toContain(
      createHash("sha256").update("fake-state-1").digest("hex"),
    )
  })

  it("refuses a foreign login URL with a fixed 502 and no cookie", async () => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockResolvedValue({
      url: "https://evil.example/phish?state=abcdefgh-state",
    })
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(502)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "google_unavailable" },
    })
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
  })

  it("maps an unsupported host to 501 without a cookie", async () => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "googleLoginUrl").mockRejectedValue(
      new BackendError("unsupported", "Hans Google connect is not available yet (hans#85)"),
    )
    const response = await post(server, cookie, "/api/auth/google/login-url")
    expect(response.status).toBe(501)
    expect(response.headers.get("set-cookie") ?? "").not.toContain("oc_google_state")
  })
})

describe("GET /api/auth/google/callback", () => {
  it("forwards exactly {code, state}, clears the cookie and redirects connected", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const { callbackPath, stateCookie } = await startFlow(server, cookie)

    const response = await callback(server, `${cookie}; ${stateCookie}`, callbackPath)

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/apps?google=connected")
    expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    expect(response.headers.get("set-cookie") ?? "").toContain("oc_google_state=;")
    expect(response.headers.get("set-cookie") ?? "").toContain("Max-Age=0")

    expect(exchange).toHaveBeenCalledTimes(1)
    const payload = exchange.mock.calls[0]?.[0] as unknown as Record<string, unknown>
    expect(Object.keys(payload).sort()).toEqual(["code", "state"])

    expect(await getStatus(server, cookie)).toMatchObject({
      state: "connected",
      account: "owner@example.com",
    })

    // Audit lines carry the fixed outcome word only — no code/state/account.
    const googleLines = warn.mock.calls.map((call) => String(call[0])).filter((line) =>
      line.includes("google oauth"),
    )
    expect(googleLines.length).toBeGreaterThan(0)
    for (const line of googleLines) {
      expect(line).not.toContain("fake-code")
      expect(line).not.toContain("fake-state")
      expect(line).not.toContain("owner@example.com")
    }
    warn.mockRestore()
  })

  it("refuses a callback without the binding cookie and forwards nothing", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { callbackPath } = await startFlow(server, cookie)

    const response = await callback(server, cookie, callbackPath)

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/apps?google=error&code=state_mismatch")
    expect(exchange).not.toHaveBeenCalled()
    expect(await getStatus(server, cookie)).toMatchObject({ state: "disconnected" })
  })

  it("refuses a callback whose state does not match the cookie", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    await startFlow(server, cookie)
    const foreign = `oc_google_state=${createHash("sha256").update("foreign-state-9").digest("hex")}`

    const response = await callback(
      server,
      `${cookie}; ${foreign}`,
      "/api/auth/google/callback?code=fake-code-1&state=fake-state-1",
    )

    expect(response.headers.get("location")).toBe("/apps?google=error&code=state_mismatch")
    expect(exchange).not.toHaveBeenCalled()
  })

  it("maps Google's error parameter to the fixed denied outcome, unreflected", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { stateCookie } = await startFlow(server, cookie)

    const response = await callback(
      server,
      `${cookie}; ${stateCookie}`,
      "/api/auth/google/callback?error=access_denied&state=fake-state-1",
    )

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/apps?google=error&code=denied")
    expect(response.headers.get("location") ?? "").not.toContain("access_denied")
    expect(exchange).not.toHaveBeenCalled()
  })

  it("rejects a replayed pair through the host's single-use exchange", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const { callbackPath, stateCookie } = await startFlow(server, cookie)

    const first = await callback(server, `${cookie}; ${stateCookie}`, callbackPath)
    expect(first.headers.get("location")).toBe("/apps?google=connected")

    // A replay also needs the (cleared) binding cookie re-presented; the
    // host-side single-use pair is the second wall and still refuses.
    const second = await callback(server, `${cookie}; ${stateCookie}`, callbackPath)
    expect(second.headers.get("location")).toBe("/apps?google=error&code=invalid")
  })

  it("rejects a missing code without forwarding", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const exchange = vi.spyOn(server.backend, "exchangeGoogleCallback")
    const { stateCookie } = await startFlow(server, cookie)

    const response = await callback(
      server,
      `${cookie}; ${stateCookie}`,
      "/api/auth/google/callback?state=fake-state-1",
    )

    expect(response.headers.get("location")).toBe("/apps?google=error&code=invalid")
    expect(exchange).not.toHaveBeenCalled()
  })

  it("throttles callback attempts per address", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    let last: Response | undefined
    for (let attempt = 0; attempt < 21; attempt += 1) {
      last = await callback(server, cookie, "/api/auth/google/callback?state=x")
    }
    expect(last?.status).toBe(429)
    expect(last?.headers.get("retry-after")).toBeTruthy()
    // Even a throttled attempt is a callback outcome: it clears the
    // single-use binding cookie and logs the fixed throttled audit word.
    expect(last?.headers.get("set-cookie") ?? "").toContain("oc_google_state=;")
    expect(last?.headers.get("set-cookie") ?? "").toContain("Max-Age=0")
    const googleLines = warn.mock.calls.map((call) => String(call[0])).filter((line) =>
      line.includes("google oauth"),
    )
    expect(googleLines.some((line) => line.endsWith("google oauth result=throttled"))).toBe(true)
    warn.mockRestore()
  })
})

describe("POST /api/auth/google/disconnect", () => {
  it("disconnects and the status reads back disconnected", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const { callbackPath, stateCookie } = await startFlow(server, cookie)
    await callback(server, `${cookie}; ${stateCookie}`, callbackPath)
    expect(await getStatus(server, cookie)).toMatchObject({ state: "connected" })

    const response = await post(server, cookie, "/api/auth/google/disconnect")
    expect(response.status).toBe(200)
    expect(await json<{ ok: boolean }>(response)).toEqual({ ok: true })
    expect(await getStatus(server, cookie)).toEqual({
      state: "disconnected",
      account: null,
      scopes: [],
    })
  })

  it("maps an unsupported host to 501", async () => {
    const server = makeServer()
    const cookie = await login(server)
    vi.spyOn(server.backend, "disconnectGoogle").mockRejectedValue(
      new BackendError("unsupported", "The OpenCode host has no Google connect API"),
    )
    const response = await post(server, cookie, "/api/auth/google/disconnect")
    expect(response.status).toBe(501)
  })
})
