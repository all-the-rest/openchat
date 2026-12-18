import { describe, expect, it } from "vitest"
import { GoogleApiClient } from "../src/google/client"
import { FixedWindowThrottle } from "../src/throttle"
import { auditLine, createAuditor } from "../src/audit"

async function errorOf(run: () => Promise<unknown>): Promise<{ code?: string; message: string }> {
  const caught = await run().catch((error: unknown) => error)
  return caught as { code?: string; message: string }
}

describe("GoogleApiClient", () => {
  it("GETs with the bearer and returns parsed JSON", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined
    const client = new GoogleApiClient({
      fetch: async (url, init) => {
        seen = { url: String(url), init }
        return new Response(JSON.stringify({ emailAddress: "owner@example.com" }), { status: 200 })
      },
      gmailBase: "https://gmail.test",
    })
    const body = await client.getJson(client.gmailProfileUrl(), "access-1")
    expect(body).toEqual({ emailAddress: "owner@example.com" })
    expect(seen?.url).toBe("https://gmail.test/gmail/v1/users/me/profile")
    expect((seen?.init?.headers as Record<string, string>).authorization).toBe("Bearer access-1")
  })

  it("maps 401 to needs_auth and never treats 403 as reconnect", async () => {
    const unauthorized = new GoogleApiClient({
      fetch: async () => new Response("quota owner@example.com", { status: 401 }),
    })
    expect((await errorOf(() => unauthorized.getJson("https://x.test", "t"))).code).toBe("needs_auth")

    // 403 is also quota/rate-limit: it must read as unavailable, not needs_auth.
    for (const status of [403, 429, 500, 503]) {
      const failing = new GoogleApiClient({
        fetch: async () => new Response("boom owner@example.com", { status }),
      })
      const error = await errorOf(() => failing.getJson("https://x.test", "t"))
      expect(error.code, `status ${status}`).toBe("unavailable")
      expect(error.message).not.toContain("owner@example.com")
      expect(error.message).not.toContain("boom")
    }
  })

  it("maps a network failure to unavailable", async () => {
    const client = new GoogleApiClient({
      fetch: async () => {
        throw new Error("ECONNREFUSED 10.0.0.1")
      },
    })
    const error = await errorOf(() => client.getJson("https://x.test", "t"))
    expect(error.code).toBe("unavailable")
    expect(error.message).not.toContain("10.0.0.1")
  })

  it("throttles by count", async () => {
    let calls = 0
    const client = new GoogleApiClient({
      fetch: async () => {
        calls += 1
        return new Response("{}", { status: 200 })
      },
      throttle: new FixedWindowThrottle({ limit: 1, windowMs: 60_000 }),
    })
    await client.getJson("https://x.test", "t")
    expect((await errorOf(() => client.getJson("https://x.test", "t"))).code).toBe("throttled")
    expect(calls).toBe(1)
  })
})

describe("audit", () => {
  it("emits fixed words only through the closed unions", () => {
    expect(auditLine("oauth", "connected")).toBe("google oauth result=connected")
    expect(auditLine("token", "needs_auth")).toBe("google token result=needs_auth")
    const lines: string[] = []
    createAuditor((line) => lines.push(line))("api", "denied")
    expect(lines).toEqual(["google api result=denied"])
  })
})
