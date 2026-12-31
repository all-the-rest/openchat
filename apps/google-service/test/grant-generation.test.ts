import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES } from "../src/auth/oauth"
import {
  REDIRECT_URI,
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

describe("authorization grant generations", () => {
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

  it("reports reauthorization for a stored grant bound to a different configured client", async () => {
    const h = await harness({
      storeSeed: {
        refreshToken: "previous-refresh",
        accessToken: "previous-access",
        accessExpiresAt: 1_800_000_000_000,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: false,
        oauthClientId: "previous-client",
        updatedAt: 0,
      },
    })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ state: "needs_auth" })
    expect(h.tokenCalls).toEqual([])
  })
})
