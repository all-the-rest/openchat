import { describe, expect, it } from "vitest"
import {
  GOOGLE_AUTH_URL,
  GOOGLE_SCOPES,
  OAuthClient,
  OAuthClientSet,
  buildLoginUrl,
  shortScope,
  validateRedirectUri,
} from "../src/auth/oauth"
import { GoogleError } from "../src/errors"

const ORIGIN = "https://chat.example.com"
const REDIRECT = `${ORIGIN}/api/auth/google/callback`

function formBody(init: RequestInit | undefined): URLSearchParams {
  return new URLSearchParams(String(init?.body ?? ""))
}

describe("buildLoginUrl", () => {
  const url = new URL(
    buildLoginUrl({
      clientId: "client-1",
      redirectUri: REDIRECT,
      state: "state-1",
      challenge: "challenge-1",
    }),
  )

  it("requests exactly the three least-privilege scopes", () => {
    expect(GOOGLE_SCOPES).toEqual([
      "https://www.googleapis.com/auth/gmail.modify",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ])
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([...GOOGLE_SCOPES])
  })

  it("asks for offline access with consent and PKCE S256", () => {
    expect(url.origin + url.pathname).toBe(GOOGLE_AUTH_URL)
    expect(url.searchParams.get("access_type")).toBe("offline")
    expect(url.searchParams.get("prompt")).toBe("consent")
    expect(url.searchParams.get("response_type")).toBe("code")
    expect(url.searchParams.get("code_challenge")).toBe("challenge-1")
    expect(url.searchParams.get("code_challenge_method")).toBe("S256")
    expect(url.searchParams.get("state")).toBe("state-1")
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT)
    expect(url.searchParams.get("client_id")).toBe("client-1")
  })

  it("never asks for openid/email or a nonce", () => {
    expect(url.searchParams.has("nonce")).toBe(false)
    const scope = url.searchParams.get("scope") ?? ""
    expect(scope).not.toContain("openid")
    expect(scope).not.toContain("userinfo")
    expect(scope).not.toContain("email")
  })
})

describe("validateRedirectUri", () => {
  it("accepts the exact allowed origin and callback path", () => {
    expect(validateRedirectUri(REDIRECT, [ORIGIN])).toBe(REDIRECT)
    expect(validateRedirectUri(`${ORIGIN}:443/api/auth/google/callback`, [ORIGIN])).toBe(REDIRECT)
  })

  it.each([
    ["a foreign origin", "https://evil.example/api/auth/google/callback"],
    ["a subdomain", "https://sub.chat.example.com/api/auth/google/callback"],
    ["the wrong path", `${ORIGIN}/api/auth/google/status`],
    ["a trailing slash", `${REDIRECT}/`],
    ["a query", `${REDIRECT}?next=/apps`],
    ["a fragment", `${REDIRECT}#frag`],
    ["userinfo", "https://chat.example.com@evil.example/api/auth/google/callback"],
    ["a control character", `${REDIRECT}\n`],
    ["an empty value", ""],
  ])("refuses %s", (_label, value) => {
    expect(() => validateRedirectUri(value, [ORIGIN])).toThrow(GoogleError)
  })
})

describe("OAuthClient", () => {
  function client(fetchImpl: typeof fetch): OAuthClient {
    return new OAuthClient({
      clientId: "client-1",
      clientSecret: "secret-1",
      fetch: fetchImpl,
      timeoutMs: 1_000,
      tokenUrl: "https://oauth.test/token",
      revokeUrl: "https://oauth.test/revoke",
    })
  }

  it("exchanges a code with the verifier and redirect in the form body", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), init }
      return new Response(
        JSON.stringify({
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          scope: `${GOOGLE_SCOPES.join(" ")}`,
        }),
        { status: 200 },
      )
    }) as typeof fetch
    const grant = await client(fetchImpl).exchangeCode({
      code: "code-1",
      verifier: "verifier-1",
      redirectUri: REDIRECT,
    })
    expect(grant.accessToken).toBe("access-1")
    expect(grant.refreshToken).toBe("refresh-1")
    expect(grant.expiresInSeconds).toBe(3600)
    expect(seen?.url).toBe("https://oauth.test/token")
    expect(seen?.init?.method).toBe("POST")
    expect(seen?.init?.headers).toMatchObject({ "content-type": "application/x-www-form-urlencoded" })
    const body = formBody(seen?.init)
    expect(body.get("code")).toBe("code-1")
    expect(body.get("code_verifier")).toBe("verifier-1")
    expect(body.get("redirect_uri")).toBe(REDIRECT)
    expect(body.get("grant_type")).toBe("authorization_code")
    expect(body.get("client_secret")).toBe("secret-1")
  })

  it("maps invalid_grant to a fixed code without the upstream description", async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "Token has been expired or revoked: owner@example.com",
        }),
        { status: 400 },
      )) as typeof fetch
    const error = await client(fetchImpl).refresh("refresh-1").catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GoogleError)
    expect((error as GoogleError).code).toBe("invalid_grant")
    expect((error as Error).message).not.toContain("owner@example.com")
    expect((error as Error).message).not.toContain("revoked")
  })

  it("maps a 5xx and a network failure to unavailable", async () => {
    const serverError = (async () => new Response("upstream boom", { status: 503 })) as typeof fetch
    const networkError = (async () => {
      throw new Error("ECONNREFUSED secret-host")
    }) as typeof fetch
    for (const fetchImpl of [serverError, networkError]) {
      const error = await client(fetchImpl).refresh("refresh-1").catch((caught: unknown) => caught)
      expect((error as GoogleError).code).toBe("unavailable")
      expect((error as Error).message).not.toContain("upstream boom")
      expect((error as Error).message).not.toContain("secret-host")
    }
  })

  it("revokes with the token in the body, never the URL", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = { url: String(url), init }
      return new Response("{}", { status: 200 })
    }) as typeof fetch
    await client(fetchImpl).revoke("refresh-1")
    expect(seen?.url).toBe("https://oauth.test/revoke")
    expect(seen?.url).not.toContain("refresh-1")
    expect(formBody(seen?.init).get("token")).toBe("refresh-1")
  })

  it("turns a failed revocation into unavailable (the caller still deletes)", async () => {
    const fetchImpl = (async () => new Response("nope", { status: 500 })) as typeof fetch
    await expect(client(fetchImpl).revoke("refresh-1")).rejects.toMatchObject({
      code: "unavailable",
    })
  })
})

describe("OAuthClientSet", () => {
  function clientWith(id: string, fetchImpl: typeof fetch): OAuthClient {
    return new OAuthClient({
      clientId: id,
      clientSecret: `${id}-secret`,
      fetch: fetchImpl,
      tokenUrl: "https://oauth.test/token",
    })
  }

  function grantFetch(seen: string[]): typeof fetch {
    return (async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(new URLSearchParams(String(init?.body)).get("client_id") ?? "")
      return new Response(JSON.stringify({ access_token: "access-1", expires_in: 3600 }))
    }) as typeof fetch
  }

  it("refreshes web grants with the Web client and imported ones with the Desktop client", async () => {
    const seen: string[] = []
    const fetchImpl = grantFetch(seen)
    const clients = new OAuthClientSet({
      web: clientWith("web-id", fetchImpl),
      desktop: clientWith("desktop-id", fetchImpl),
    })
    await clients.refresh("refresh-1")
    await clients.refresh("refresh-1", "desktop")
    expect(seen).toEqual(["web-id", "desktop-id"])
  })

  it("refuses a Desktop refresh when the Desktop client is not configured", () => {
    const clients = new OAuthClientSet({ web: clientWith("web-id", grantFetch([])) })
    const error = (() => {
      try {
        clients.client("desktop")
        return null
      } catch (caught) {
        return caught as GoogleError
      }
    })()
    expect(error?.code).toBe("not_configured")
  })
})

describe("shortScope", () => {
  it("strips only the Google prefix", () => {
    expect(shortScope("https://www.googleapis.com/auth/gmail.modify")).toBe("gmail.modify")
    expect(shortScope("calendar.events")).toBe("calendar.events")
  })
})
