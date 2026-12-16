import { describe, expect, it } from "vitest"
import type { OpenCodeClient } from "@opencode/client"
import { LiveBackend } from "../src/live"
import { hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

const LOGIN_URL =
  "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=state-12345678&code_challenge=cc"

describe("Hans Google connect (#87, hans#85)", () => {
  it("maps status field-by-field and never lets extra host fields cross", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/google/status")) {
        return jsonResponse({
          state: "connected",
          account: "owner@gmail.example",
          scopes: [
            "gmail.modify",
            "https://www.googleapis.com/auth/calendar.events",
            "calendar.calendarlist.readonly",
          ],
          // Hostile extras: token material must never reach the port.
          accessToken: "ya29-secret",
          refreshToken: "1//secret-refresh",
        })
      }
      return jsonResponse({}, 404)
    })

    const status = await backend.googleStatus()
    expect(status).toEqual({
      state: "connected",
      account: "owner@gmail.example",
      scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly"],
    })
    expect(JSON.stringify(status)).not.toContain("secret")
    expect(calls[0]?.method).toBe("GET")
  })

  it("passes needs_auth through and clears account/scopes when disconnected", async () => {
    const needsAuth = hansBackend(() =>
      jsonResponse({
        state: "needs_auth",
        account: "owner@gmail.example",
        scopes: ["gmail.modify"],
      }),
    )
    expect(await needsAuth.backend.googleStatus()).toEqual({
      state: "needs_auth",
      account: "owner@gmail.example",
      scopes: ["gmail.modify"],
    })

    const disconnected = hansBackend(() =>
      jsonResponse({ state: "disconnected", account: "stale@example", scopes: ["gmail.modify"] }),
    )
    expect(await disconnected.backend.googleStatus()).toEqual({
      state: "disconnected",
      account: null,
      scopes: [],
    })
  })

  it("answers unsupported while Hans has no Google routes yet (404/403/501)", async () => {
    for (const statusCode of [404, 403, 501]) {
      const { backend } = hansBackend(() =>
        jsonResponse({ message: "nothing here secret-path" }, statusCode),
      )
      const error = await rejectsWith(backend.googleStatus(), "unsupported")
      expect(error.message).toContain("hans#85")
      expect(error.message).not.toContain("secret-path")
    }
  })

  it("treats an unknown status word as unavailable, never as connected", async () => {
    const { backend } = hansBackend(() => jsonResponse({ state: "maybe" }))
    await rejectsWith(backend.googleStatus(), "unavailable")
  })

  it("builds the login URL through Hans and returns it verbatim", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/google/login-url")) return jsonResponse({ url: LOGIN_URL })
      return jsonResponse({}, 404)
    })
    expect(await backend.googleLoginUrl()).toEqual({ url: LOGIN_URL })
    expect(calls[0]?.method).toBe("POST")
    expect(calls[0]?.body).toEqual({})
  })

  it("refuses a malformed login-url answer as unavailable", async () => {
    const { backend } = hansBackend(() => jsonResponse({ url: 42 }))
    await rejectsWith(backend.googleLoginUrl(), "unavailable")
  })

  it("forwards exactly {code, state} on callback exchange", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/google/callback")) return jsonResponse({ ok: true })
      return jsonResponse({}, 404)
    })
    await backend.exchangeGoogleCallback({ code: "auth-code", state: "state-12345678" })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.method).toBe("POST")
    expect(Object.keys(calls[0]?.body as Record<string, unknown>).sort()).toEqual([
      "code",
      "state",
    ])
    expect(calls[0]?.body).toEqual({ code: "auth-code", state: "state-12345678" })
  })

  it("genericizes a rejected callback: fixed invalid wording, no upstream echo", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ message: "bad code auth-code-secret for state-12345678" }, 400),
    )
    const error = await rejectsWith(
      backend.exchangeGoogleCallback({ code: "auth-code-secret", state: "state-12345678" }),
      "invalid",
    )
    expect(error.message).toBe("Hans rejected the Google request")
    expect(error.message).not.toContain("auth-code-secret")
    expect(error.message).not.toContain("state-12345678")
  })

  it("disconnects through Hans and maps a missing route to unsupported", async () => {
    const ok = hansBackend((call) => {
      if (call.url.endsWith("/api/google/disconnect")) return jsonResponse({ ok: true })
      return jsonResponse({}, 404)
    })
    await ok.backend.disconnectGoogle()
    expect(ok.calls[0]?.method).toBe("POST")
    expect(ok.calls[0]?.body).toEqual({})

    const missing = hansBackend(() => jsonResponse({}, 404))
    const error = await rejectsWith(missing.backend.disconnectGoogle(), "unsupported")
    expect(error.message).toContain("hans#85")
  })
})

describe("LiveBackend Google connect (#87)", () => {
  it("answers unsupported for every Google method", async () => {
    const live = new LiveBackend({
      baseUrl: "http://unused",
      password: "unused",
      workspace: "/workspace",
      client: {} as unknown as OpenCodeClient,
    })
    for (const call of [
      () => live.googleStatus(),
      () => live.googleLoginUrl(),
      () => live.exchangeGoogleCallback({ code: "c", state: "s" }),
      () => live.disconnectGoogle(),
    ]) {
      const error = await rejectsWith(call(), "unsupported")
      expect(error.message).toContain("no Google connect API")
    }
  })
})
