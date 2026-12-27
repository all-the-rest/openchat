import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES } from "../src/auth/oauth"
import {
  REDIRECT_URI,
  internalRequest,
  makeHarness,
  type Harness,
} from "./harness"

/**
 * The unconfigured-instance Google status cases (#288), split from
 * `internal-routes.test.ts` for the file-length budget.
 */

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function harness(options?: Parameters<typeof makeHarness>[0]): Promise<Harness> {
  const built = await makeHarness(options)
  cleanups.push(built.cleanup)
  return built
}

describe("GET /internal/google/status when unconfigured (#288)", () => {
  it("answers not_configured without a web client and without a grant (#288)", async () => {
    const h = await harness({ configured: false })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    expect(await response.json()).toEqual({
      state: "not_configured",
      account: null,
      scopes: [],
      configuration: { missingClient: "web" },
    })
  })

  it.each([false, true])(
    "reports neutral not_configured for a stored Web grant when its client is absent (needsAuth=%s)",
    async (needsAuth) => {
      const h = await harness({
        configured: false,
        storeSeed: {
          refreshToken: "refresh-1",
          accessToken: "access-1",
          accessExpiresAt: 0,
          scopes: [...GOOGLE_SCOPES],
          account: "owner@example.com",
          needsAuth,
          updatedAt: 0,
        },
      })
      const response = await h.app.request(internalRequest("/internal/google/status"))
      expect(await response.json()).toEqual({
        state: "not_configured",
        account: null,
        scopes: [],
        configuration: { missingClient: "web" },
      })
      expect(h.tokenCalls).toHaveLength(0)
      expect(h.apiCalls).toHaveLength(0)
    },
  )

  it("keeps a Desktop-imported grant visible when the Web client is absent", async () => {
    const h = await harness({
      configured: false,
      storeSeed: {
        refreshToken: "refresh-desktop",
        accessToken: "access-desktop",
        accessExpiresAt: 0,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: false,
        client: "desktop",
        updatedAt: 0,
      },
    })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    expect(await response.json()).toEqual({
      state: "connected",
      account: "owner@example.com",
      scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly"],
    })
    expect(h.tokenCalls).toHaveLength(0)
  })

  it.each([false, true])(
    "reports a missing Desktop OAuth client instead of a Desktop grant state (needsAuth=%s)",
    async (needsAuth) => {
      const h = await harness({
        configured: true,
        desktopConfigured: false,
        storeSeed: {
          refreshToken: "refresh-desktop",
          accessToken: needsAuth ? null : "access-desktop",
          accessExpiresAt: needsAuth ? null : 0,
          scopes: [...GOOGLE_SCOPES],
          account: "owner@example.com",
          needsAuth,
          client: "desktop",
          updatedAt: 0,
        },
      })
      const response = await h.app.request(internalRequest("/internal/google/status"))
      expect(await response.json()).toEqual({
        state: "not_configured",
        account: null,
        scopes: [],
        configuration: { missingClient: "desktop" },
      })
      expect(h.tokenCalls).toHaveLength(0)
      expect(h.apiCalls).toHaveLength(0)
    },
  )

  it("marks Desktop needs_auth for CLI re-import when browser OAuth is unavailable", async () => {
    const h = await harness({
      configured: false,
      desktopConfigured: true,
      storeSeed: {
        refreshToken: "refresh-desktop",
        accessToken: null,
        accessExpiresAt: null,
        scopes: [...GOOGLE_SCOPES],
        account: "owner@example.com",
        needsAuth: true,
        client: "desktop",
        updatedAt: 0,
      },
    })
    const response = await h.app.request(internalRequest("/internal/google/status"))
    expect(await response.json()).toEqual({
      state: "needs_auth",
      account: "owner@example.com",
      scopes: ["gmail.modify", "calendar.events", "calendar.calendarlist.readonly"],
      recovery: "desktop_import",
    })
  })

  it("refuses login-url with the fixed not_configured code when unconfigured (#288)", async () => {
    const h = await harness({ configured: false })
    const response = await h.app.request(
      internalRequest("/internal/google/login-url", {
        method: "POST",
        body: JSON.stringify({ redirectUri: REDIRECT_URI }),
      }),
    )
    expect(response.status).toBe(501)
    expect(await response.json()).toEqual({ error: { code: "not_configured" } })
    expect(h.audit).toContain("oauth not_configured")
  })
})
