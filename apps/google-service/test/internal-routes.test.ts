import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES } from "../src/auth/oauth"
import {
  ALLOWED_ORIGIN,
  CLIENT_ID,
  INTERNAL_TOKEN,
  REDIRECT_URI,
  REVOKE_URL,
  TOKEN_URL,
  internalRequest,
  jsonResponse,
  makeHarness,
  type Harness,
} from "./harness"

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function harness(options?: Parameters<typeof makeHarness>[0]): Promise<Harness> {
  const built = await makeHarness(options)
  cleanups.push(built.cleanup)
  return built
}

function grantBody(): Record<string, unknown> {
  return {
    access_token: "access-fresh",
    refresh_token: "refresh-fresh",
    expires_in: 3600,
    scope: GOOGLE_SCOPES.join(" "),
  }
}

async function loginState(h: Harness): Promise<string> {
  const response = await h.app.request(
    internalRequest("/internal/google/login-url", {
      method: "POST",
      body: JSON.stringify({ redirectUri: REDIRECT_URI }),
    }),
  )
  expect(response.status).toBe(200)
  const { url } = (await response.json()) as { url: string }
  const state = new URL(url).searchParams.get("state")
  expect(state).toBeTruthy()
  return state as string
}

describe("internal bearer", () => {
  it("refuses a missing or wrong token and accepts the configured one", async () => {
    const h = await harness()
    expect((await h.app.request(internalRequest("/internal/google/status", {}, null))).status).toBe(401)
    expect(
      (await h.app.request(internalRequest("/internal/google/status", {}, "wrong-token-012345678901234567890"))).status,
    ).toBe(401)
    expect((await h.app.request(internalRequest("/internal/google/status"))).status).toBe(200)
    // /healthz stays open (compose healthcheck).
    expect((await h.app.request("/healthz")).status).toBe(200)
  })
})

describe("GET /internal/google/status", () => {
  it("answers disconnected with no secrets", async () => {
    const h = await harness()
    const response = await h.app.request(internalRequest("/internal/google/status"))
    const body = (await response.json()) as Record<string, unknown>
    expect(body).toEqual({ state: "disconnected", account: null, scopes: [] })
    expect(Object.keys(body).sort()).toEqual(["account", "scopes", "state"])
  })

  it("answers connected with the account and short scope names", async () => {
    const h = await harness({
      storeSeed: {
        refreshToken: "refresh-1",
        accessToken: "access-1",
        accessExpiresAt: 0,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: false,
        updatedAt: 0,
      },
    })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    const text = await response.text()
    expect(JSON.parse(text)).toEqual({
      state: "connected",
      account: "owner@example.com",
      scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly"],
    })
    expect(text).not.toContain("refresh-1")
    expect(text).not.toContain("access-1")
  })

  it("answers needs_auth after a dead grant was persisted", async () => {
    const h = await harness({
      storeSeed: {
        refreshToken: "refresh-1",
        accessToken: null,
        accessExpiresAt: null,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: true,
        updatedAt: 0,
      },
    })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    expect(await response.json()).toMatchObject({ state: "needs_auth", account: "owner@example.com" })
  })

})

describe("POST /internal/google/login-url", () => {
  it("mints state + PKCE and returns the pinned authorization URL", async () => {
    const h = await harness()
    const response = await h.app.request(
      internalRequest("/internal/google/login-url", {
        method: "POST",
        body: JSON.stringify({ redirectUri: REDIRECT_URI }),
      }),
    )
    expect(response.status).toBe(200)
    const { url } = (await response.json()) as { url: string }
    const parsed = new URL(url)
    expect(parsed.searchParams.get("client_id")).toBe(CLIENT_ID)
    expect(parsed.searchParams.get("redirect_uri")).toBe(REDIRECT_URI)
    expect(parsed.searchParams.get("access_type")).toBe("offline")
    expect(parsed.searchParams.get("prompt")).toBe("consent")
    expect(parsed.searchParams.get("code_challenge_method")).toBe("S256")
    expect(parsed.searchParams.has("nonce")).toBe(false)
    expect(h.state.size()).toBe(1)
    expect(h.audit).toContain("oauth started")
  })

  it("refuses a missing or foreign redirect_uri", async () => {
    const h = await harness()
    for (const body of [
      {},
      { redirectUri: `https://evil.example/api/auth/google/callback` },
      { redirectUri: `${ALLOWED_ORIGIN}/api/auth/google/status` },
      { redirectUri: `${ALLOWED_ORIGIN}/api/auth/google/callback?x=1` },
    ]) {
      const response = await h.app.request(
        internalRequest("/internal/google/login-url", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(400)
      const text = await response.text()
      expect(text).not.toContain("evil.example")
    }
    expect(h.state.size()).toBe(0)
  })
})

describe("POST /internal/google/callback", () => {
  it("exchanges a valid pair once and stores the encrypted grant", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grantBody()) })
    const state = await loginState(h)
    const response = await h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state }),
      }),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
    const saved = await h.store.load()
    expect(saved).toMatchObject({
      refreshToken: "refresh-fresh",
      accessToken: "access-fresh",
      account: "owner@example.com",
      needsAuth: false,
    })
    expect(h.audit).toContain("oauth connected")
    const exchange = h.tokenCalls.find((call) => call.url === TOKEN_URL)
    expect(exchange).toBeDefined()
  })

  it("consumes the state before the exchange: a failed exchange cannot be replayed", async () => {
    let mode: "fail" | "ok" = "fail"
    const h = await harness({
      tokenResponder: () =>
        mode === "fail" ? jsonResponse({ error: "invalid_grant" }, 400) : jsonResponse(grantBody()),
    })
    const state = await loginState(h)
    const pair = JSON.stringify({ code: "code-1", state })
    const first = await h.app.request(
      internalRequest("/internal/google/callback", { method: "POST", body: pair }),
    )
    expect(first.status).toBe(400)
    mode = "ok"
    const replay = await h.app.request(
      internalRequest("/internal/google/callback", { method: "POST", body: pair }),
    )
    expect(replay.status).toBe(400)
    expect(await h.store.load()).toBeNull()
  })

  it("rejects a replayed pair after a successful exchange", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grantBody()) })
    const state = await loginState(h)
    const pair = JSON.stringify({ code: "code-1", state })
    expect(
      (await h.app.request(internalRequest("/internal/google/callback", { method: "POST", body: pair }))).status,
    ).toBe(200)
    expect(
      (await h.app.request(internalRequest("/internal/google/callback", { method: "POST", body: pair }))).status,
    ).toBe(400)
  })

  it("rejects malformed pairs without touching the state store", async () => {
    const h = await harness()
    for (const body of [
      {},
      { code: "code-1" },
      { code: "", state: "state-state-1234" },
      { code: "code-1", state: "short" },
      { code: "x".repeat(4097), state: "state-state-1234" },
    ]) {
      const response = await h.app.request(
        internalRequest("/internal/google/callback", {
          method: "POST",
          body: JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(400)
    }
  })

  it("rejects unknown body keys without consuming the state", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grantBody()) })
    const state = await loginState(h)
    const rejected = await h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state, extra: "x" }),
      }),
    )
    expect(rejected.status).toBe(400)
    // Still usable: the refusal happened before the state was consumed.
    const accepted = await h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state }),
      }),
    )
    expect(accepted.status).toBe(200)
  })

  it("rejects a callback superseded by a concurrent grant replacement", async () => {
    let releaseAccount: (() => void) | undefined
    const accountGate = new Promise<void>((resolve) => {
      releaseAccount = resolve
    })
    let accountStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      accountStarted = resolve
    })
    const h = await harness({
      storeSeed: {
        refreshToken: "seed-refresh",
        accessToken: null,
        accessExpiresAt: null,
        scopes: [...GOOGLE_SCOPES],
        account: null,
        needsAuth: true,
        updatedAt: 0,
      },
      tokenResponder: () => jsonResponse(grantBody()),
      apiResponder: (call) => {
        if (call.url.includes("/gmail/")) {
          accountStarted?.()
          return accountGate.then(() => jsonResponse({ emailAddress: "owner@example.com" }))
        }
        return jsonResponse({ id: "owner@example.com" })
      },
    })
    const state = await loginState(h)
    const callback = h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state }),
      }),
    )
    await started
    // Lands while the callback is between its exchange and its write.
    await h.store.update((current) => ({ ...current!, refreshToken: "concurrent-refresh" }))
    releaseAccount?.()
    expect((await callback).status).toBe(400)
    expect(await h.store.load()).toMatchObject({
      refreshToken: "concurrent-refresh",
      accessToken: null,
      needsAuth: true,
    })
  })

  it.each(["web", "desktop"] as const)("refuses missing refresh token on reconnect from %s without changing existing grant", async (client) => {
    const h = await harness({
      storeSeed: {
        refreshToken: "previous-refresh",
        accessToken: "previous-access",
        accessExpiresAt: 1_800_000_000_000,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: false,
        client,
        oauthClientId: "previous-client",
        updatedAt: 0,
      },
      tokenResponder: () => jsonResponse({
        access_token: "new-access",
        expires_in: 3600,
        scope: GOOGLE_SCOPES.join(" "),
      }),
      apiResponder: () => jsonResponse({ emailAddress: "different@example.com" }),
    })
    const before = await h.store.load()
    const state = await loginState(h)
    const result = await h.app.request(internalRequest("/internal/google/callback", {
      method: "POST",
      body: JSON.stringify({ code: "code-1", state }),
    }))
    expect(result.status).toBe(409)
    expect(await result.json()).toEqual({ error: { code: "needs_auth" } })
    expect(await h.store.load()).toEqual(before)
  })

  it("does not resurrect a grant using a state minted before disconnect", async () => {
    const h = await harness({ tokenResponder: () => jsonResponse(grantBody()) })
    const state = await loginState(h)
    await h.app.request(internalRequest("/internal/google/disconnect", { method: "POST", body: "{}" }))
    const result = await h.app.request(internalRequest("/internal/google/callback", {
      method: "POST",
      body: JSON.stringify({ code: "code-1", state }),
    }))
    expect(result.status).toBe(400)
    expect(await h.store.load()).toBeNull()
  })

  it("never reflects Google's error text", async () => {
    const h = await harness({
      tokenResponder: () =>
        jsonResponse(
          { error: "invalid_grant", error_description: "Bad code for owner@example.com" },
          400,
        ),
    })
    const state = await loginState(h)
    const response = await h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state }),
      }),
    )
    expect(response.status).toBe(400)
    const text = await response.text()
    expect(text).not.toContain("owner@example.com")
    expect(text).not.toContain("Bad code")
  })

  it("falls back to the Calendar primary id when Gmail fails", async () => {
    const h = await harness({
      tokenResponder: () => jsonResponse(grantBody()),
      apiResponder: (call) =>
        call.url.includes("/gmail/")
          ? new Response("boom", { status: 500 })
          : jsonResponse({ id: "calendar-owner@example.com" }),
    })
    const state = await loginState(h)
    await h.app.request(
      internalRequest("/internal/google/callback", {
        method: "POST",
        body: JSON.stringify({ code: "code-1", state }),
      }),
    )
    expect((await h.store.load())?.account).toBe("calendar-owner@example.com")
  })
})

describe("POST /internal/google/disconnect", () => {
  const seed = {
    refreshToken: "refresh-1",
    accessToken: "access-1",
    accessExpiresAt: 0,
    scopes: [...GOOGLE_SCOPES],
    account: "owner@example.com",
    needsAuth: false,
    updatedAt: 0,
  }

  it("revokes with the token in the body and deletes the local grant", async () => {
    const h = await harness({ storeSeed: seed, tokenResponder: () => jsonResponse({}) })
    const response = await h.app.request(
      internalRequest("/internal/google/disconnect", { method: "POST", body: "{}" }),
    )
    expect(response.status).toBe(200)
    expect(await h.store.load()).toBeNull()
    const call = h.tokenCalls.find((entry) => entry.url === REVOKE_URL)
    expect(call).toBeDefined()
    expect(call?.url).not.toContain("refresh-1")
    expect(new URLSearchParams(String(call?.init?.body)).get("token")).toBe("refresh-1")
    expect(h.audit).toContain("oauth disconnected")
  })

  it("deletes even when revocation fails", async () => {
    const h = await harness({
      storeSeed: seed,
      tokenResponder: () => new Response("revoke failed", { status: 500 }),
    })
    const response = await h.app.request(
      internalRequest("/internal/google/disconnect", { method: "POST", body: "{}" }),
    )
    expect(response.status).toBe(200)
    expect(await h.store.load()).toBeNull()
    expect(h.audit).toContain("oauth unavailable")
    expect(h.audit).toContain("oauth disconnected")
  })
})
