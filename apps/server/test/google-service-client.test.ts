import { describe, expect, it, vi } from "vitest"
import { BackendError } from "@openchat/opencode"
import {
  GOOGLE_SERVICE_TIMEOUT_MS,
  GoogleServiceClient,
  normalizeServiceStatus,
} from "../src/google-service-client"
import { loadGoogleServiceEnv } from "../src/env-google"
import { login, makeServer } from "./helpers"

const TOKEN = "internal-token-0123456789abcdef0123456789"
const BASE = "http://google-service:8805"

interface Call {
  url: string
  init: RequestInit | undefined
}

function client(answer: (call: Call) => Response | Promise<Response>, timeoutMs?: number) {
  const calls: Call[] = []
  const instance = new GoogleServiceClient({
    url: BASE,
    token: TOKEN,
    timeoutMs,
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      calls.push(call)
      return answer(call)
    },
  })
  return { instance, calls }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

describe("loadGoogleServiceEnv", () => {
  it("is null when the service is not configured (today's behaviour)", () => {
    expect(loadGoogleServiceEnv({})).toBeNull()
  })

  it("refuses a half-configured pair", () => {
    expect(() => loadGoogleServiceEnv({ GOOGLE_SERVICE_URL: BASE })).toThrow(
      /GOOGLE_INTERNAL_TOKEN/,
    )
    expect(() => loadGoogleServiceEnv({ GOOGLE_INTERNAL_TOKEN: TOKEN })).toThrow(
      /GOOGLE_SERVICE_URL/,
    )
  })

  it("normalizes the base URL and validates the origin", () => {
    expect(loadGoogleServiceEnv({ GOOGLE_SERVICE_URL: `${BASE}/`, GOOGLE_INTERNAL_TOKEN: TOKEN })).toEqual({
      url: BASE,
      token: TOKEN,
    })
    for (const url of ["ftp://x", "http://user:pass@x", "http://x/?q=1", "http://x/#f", "not a url"]) {
      expect(() => loadGoogleServiceEnv({ GOOGLE_SERVICE_URL: url, GOOGLE_INTERNAL_TOKEN: TOKEN })).toThrow()
    }
    expect(() =>
      loadGoogleServiceEnv({ GOOGLE_SERVICE_URL: BASE, GOOGLE_INTERNAL_TOKEN: "short" }),
    ).toThrow(/32/)
  })
})

describe("GoogleServiceClient", () => {
  it("forwards status with the bearer and picks only the contract fields", async () => {
    const { instance, calls } = client(() =>
      json({ state: "connected", account: "owner@example.com", scopes: ["gmail.modify"], refreshToken: "leak" }),
    )
    expect(await instance.googleStatus()).toEqual({
      state: "connected",
      account: "owner@example.com",
      scopes: ["gmail.modify"],
    })
    expect(calls[0]?.url).toBe(`${BASE}/internal/google/status`)
    expect(calls[0]?.init?.method).toBe("GET")
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
  })

  it("passes the BFF-derived redirect_uri to login-url", async () => {
    const { instance, calls } = client(() => json({ url: "https://accounts.google.com/x?state=abcdefgh" }))
    const redirectUri = "https://chat.example.com/api/auth/google/callback"
    expect(await instance.googleLoginUrl({ redirectUri })).toEqual({
      url: "https://accounts.google.com/x?state=abcdefgh",
    })
    expect(calls[0]?.url).toBe(`${BASE}/internal/google/login-url`)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ redirectUri })
  })

  it("forwards exactly {code, state} on the callback and {} on disconnect", async () => {
    const { instance, calls } = client(() => json({ ok: true }))
    await instance.exchangeGoogleCallback({ code: "code-1", state: "state-1" })
    await instance.disconnectGoogle()
    expect(calls[0]?.url).toBe(`${BASE}/internal/google/callback`)
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ code: "code-1", state: "state-1" })
    expect(calls[1]?.url).toBe(`${BASE}/internal/google/disconnect`)
    expect(JSON.parse(String(calls[1]?.init?.body))).toEqual({})
  })

  it.each([
    [400, "invalid"],
    [404, "unsupported"],
    [501, "unsupported"],
    [401, "unavailable"],
    [429, "unavailable"],
    [503, "unavailable"],
  ])("maps upstream %i to %s without forwarding the body", async (status, code) => {
    const { instance } = client(() => new Response("upstream secret text", { status }))
    const error = await instance.googleStatus().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(BackendError)
    expect((error as BackendError).code).toBe(code)
    expect((error as Error).message).not.toContain("upstream secret text")
  })

  it("times out into a fixed unavailable error", async () => {
    const instance = new GoogleServiceClient({
      url: BASE,
      token: TOKEN,
      timeoutMs: 5,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
        }),
    })
    const error = await instance.googleStatus().catch((caught: unknown) => caught)
    expect((error as BackendError).code).toBe("unavailable")
    expect(GOOGLE_SERVICE_TIMEOUT_MS).toBeGreaterThan(5)
  })

  it("rejects a status answer with an unknown state", () => {
    expect(() => normalizeServiceStatus({ state: "connecting" })).toThrow(BackendError)
  })

  it("passes not_configured through and drops stray account/scopes (#288)", () => {
    expect(
      normalizeServiceStatus({
        state: "not_configured",
        account: "stale@example.com",
        scopes: ["gmail.modify"],
      }),
    ).toEqual({ state: "not_configured", account: null, scopes: [] })
  })

  it("preserves only a typed missing OAuth client detail", () => {
    expect(
      normalizeServiceStatus({
        state: "not_configured",
        configuration: { missingClient: "desktop", extra: "drop" },
      }),
    ).toEqual({
      state: "not_configured",
      account: null,
      scopes: [],
      configuration: { missingClient: "desktop" },
    })
    expect(
      normalizeServiceStatus({
        state: "not_configured",
        configuration: { missingClient: "other" },
      }),
    ).toEqual({ state: "not_configured", account: null, scopes: [] })
  })

  it("preserves only the known Desktop re-import recovery hint", () => {
    expect(
      normalizeServiceStatus({
        state: "needs_auth",
        account: "owner@example.com",
        scopes: ["gmail.modify"],
        recovery: "desktop_import",
        extra: "drop",
      }),
    ).toEqual({
      state: "needs_auth",
      account: "owner@example.com",
      scopes: ["gmail.modify"],
      recovery: "desktop_import",
    })
  })
})

describe("Google connect route forwarding", () => {
  it("passes origin + callback path as redirectUri to the port", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const spy = vi.spyOn(server.backend, "googleLoginUrl")
    const response = await server.app.request("/api/auth/google/login-url", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(response.status).toBe(200)
    expect(spy).toHaveBeenCalledWith({
      redirectUri: "http://localhost/api/auth/google/callback",
    })
  })
})
