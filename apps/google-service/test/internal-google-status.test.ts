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
    expect(await response.json()).toEqual({ state: "not_configured", account: null, scopes: [] })
  })

  it("a stored grant outranks the missing web client (#288)", async () => {
    const h = await harness({
      configured: false,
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
    expect(await response.json()).toMatchObject({ state: "connected", account: "owner@example.com" })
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
