import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"
import { parseSignupGroups } from "../src/env-browser-auth"
import {
  isTrustedProxy,
  matchedSignupGroup,
  parseEndSessionUrl,
  parseIdentityHeader,
  parseTrustedProxy,
  readTrustedEmail,
  readTrustedGroups,
  readTrustedIdentity,
} from "../src/header-auth"
import { makeConfig } from "./helpers"

/** The only identity vars header mode adds beyond the mode itself. */
const HEADER_ENV = {
  NODE_ENV: "production",
  BACKEND_MODE: "hans",
  HANS_PASSWORD: "service-password",
  AUTH_MODE: "header",
  AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7/32",
  AUTHENTIK_END_SESSION_URL: "https://auth.all-the.rest/flows/-/default/invalidation/",
  MEMORY_INTERNAL_TOKEN: "test-memory-internal-token-0123456789",
}

describe("header-mode env", () => {
  it("defaults the identity header to the stable Authentik uid", () => {
    expect(parseIdentityHeader(undefined)).toBe("x-authentik-uid")
    const config = makeConfig({
      AUTH_MODE: "header",
      AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7/32",
      AUTHENTIK_END_SESSION_URL: "https://auth.example.com/logout",
    })
    expect(config.AUTH_MODE).toBe("header")
    expect(config.AUTH_IDENTITY_HEADER).toBe("x-authentik-uid")
  })

  it("normalizes trusted proxy values and validates their shape", () => {
    expect(parseTrustedProxy(" 172.18.0.7 ")).toBe("172.18.0.7/32")
    expect(parseTrustedProxy("172.18.0.0/24")).toBe("172.18.0.0/24")
    expect(parseTrustedProxy("fd00::1")).toBe("fd00::1/128")
    for (const value of ["not-an-ip", "172.18.0.7/33", "172.18.0.7/-1", "172.18.0.7/32/8", "::/129"]) {
      expect(() => parseTrustedProxy(value)).toThrow(/IP address or CIDR/)
    }
    // /0 would trust every peer; that must be a boot error, not a silent width.
    expect(() => parseTrustedProxy("0.0.0.0/0")).toThrow(/must not have prefix \/0/)
    expect(() => parseTrustedProxy("::/0")).toThrow(/must not have prefix \/0/)
  })

  it("matches only the configured direct peer, never a forwarded address", () => {
    expect(isTrustedProxy("172.18.0.7", "172.18.0.7/32")).toBe(true)
    expect(isTrustedProxy("172.18.0.6", "172.18.0.7/32")).toBe(false)
    expect(isTrustedProxy("172.18.0.9", "172.18.0.0/24")).toBe(true)
    expect(isTrustedProxy("172.19.0.7", "172.18.0.0/24")).toBe(false)
    expect(isTrustedProxy("fd00::1", "fd00::/64")).toBe(true)
    expect(isTrustedProxy(undefined, "172.18.0.7/32")).toBe(false)
    expect(isTrustedProxy("172.18.0.7", "nonsense")).toBe(false)
    expect(isTrustedProxy("172.18.0.7", "0.0.0.0/0")).toBe(false)
    // A dual-stack socket may report the IPv4 peer in mapped form, and vice
    // versa; both spellings describe the same peer.
    expect(isTrustedProxy("::ffff:172.18.0.7", "172.18.0.7/32")).toBe(true)
    expect(isTrustedProxy("172.18.0.7", "::ffff:172.18.0.0/120")).toBe(true)
    expect(isTrustedProxy("::ffff:172.18.0.7", "::ffff:172.18.0.0/120")).toBe(true)
    expect(isTrustedProxy("::ffff:172.19.0.7", "172.18.0.0/24")).toBe(false)
  })

  it("validates the end-session URL as an absolute https address", () => {
    expect(parseEndSessionUrl("https://auth.example.com/logout")).toBe(
      "https://auth.example.com/logout",
    )
    expect(() => parseEndSessionUrl("http://auth.example.com/logout")).toThrow(/must use https/)
    expect(() => parseEndSessionUrl("/logout")).toThrow(/absolute https URL/)
    expect(() => parseEndSessionUrl("https://user:pass@auth.example.com/logout")).toThrow(
      /must not embed credentials/,
    )
  })

  it("refuses a non-lowercase or smuggled header name", () => {
    for (const value of ["X-Authentik-Uid", "x-auth uid", "x-auth,uid", "x-auth:uid", ""]) {
      if (value === "") {
        expect(parseIdentityHeader(value)).toBe("x-authentik-uid")
        continue
      }
      expect(() => parseIdentityHeader(value)).toThrow(/lowercase HTTP header name/)
    }
  })

  it("refuses an identity header or proxy range the gate does not handle", () => {
    // A header Caddy does not strip would be client-supplied in header mode.
    for (const value of ["x-auth-user", "x-authentik-username", "x-forwarded-user"]) {
      expect(() =>
        loadEnv({ source: { ...HEADER_ENV, AUTH_IDENTITY_HEADER: value } }),
      ).toThrow(/only x-authentik-uid/)
    }
    // Only Caddy's direct address is trusted, never a whole subnet. The
    // prefix is family-specific: an IPv6 /32 is a network, not one host.
    for (const value of ["172.18.0.0/24", "fd00::/64", "fd00::/32"]) {
      expect(() =>
        loadEnv({ source: { ...HEADER_ENV, AUTH_HEADER_TRUSTED_PROXY: value } }),
      ).toThrow(/single host address/)
    }
    // A bare IP is a host and still boots.
    const host = loadEnv({ source: { ...HEADER_ENV, AUTH_HEADER_TRUSTED_PROXY: "172.18.0.7" } })
    expect(host.AUTH_HEADER_TRUSTED_PROXY).toBe("172.18.0.7/32")
    const v6 = loadEnv({ source: { ...HEADER_ENV, AUTH_HEADER_TRUSTED_PROXY: "fd00::1" } })
    expect(v6.AUTH_HEADER_TRUSTED_PROXY).toBe("fd00::1/128")
    // Session mode keeps rollback values untouched, even ones header mode refuses.
    const rollback = makeConfig({
      AUTH_HEADER_TRUSTED_PROXY: "172.18.0.0/24",
      AUTH_IDENTITY_HEADER: "x-auth-user",
    })
    expect(rollback.AUTH_HEADER_TRUSTED_PROXY).toBe("172.18.0.0/24")
    expect(rollback.AUTH_IDENTITY_HEADER).toBe("x-auth-user")
  })

  it("boots header mode without a login credential, session secret or secure cookie", () => {
    const warnings: string[] = []
    const config = loadEnv({
      source: { ...HEADER_ENV, OPENCHAT_PASSWORD: undefined, SESSION_SECRET: undefined },
      warn: (message) => warnings.push(message),
    })
    expect(config.AUTH_MODE).toBe("header")
    expect(config.OPENCHAT_PASSWORD).toBe("")
    expect(config.COOKIE_SECURE).toBe(false)
    expect(config.AUTH_HEADER_TRUSTED_PROXY).toBe("172.18.0.7/32")
    expect(config.AUTHENTIK_END_SESSION_URL).toBe(
      "https://auth.all-the.rest/flows/-/default/invalidation/",
    )
    expect(warnings.some((entry) => entry.includes("AUTH_MODE=header"))).toBe(true)
  })

  it("requires the trusted proxy and the logout URL in header mode", () => {
    expect(() =>
      loadEnv({
        source: { ...HEADER_ENV, AUTH_HEADER_TRUSTED_PROXY: undefined },
        warn: () => {},
      }),
    ).toThrow(/AUTH_HEADER_TRUSTED_PROXY must be set/)
    expect(() =>
      loadEnv({
        source: { ...HEADER_ENV, AUTHENTIK_END_SESSION_URL: undefined },
        warn: () => {},
      }),
    ).toThrow(/AUTHENTIK_END_SESSION_URL must be set/)
  })

  it("still validates kept rollback values in session mode", () => {
    const config = loadEnv({
      source: {
        ...HEADER_ENV,
        AUTH_MODE: "session",
        OPENCHAT_PASSWORD: "kept-for-rollback",
        SESSION_SECRET: "a".repeat(32),
        COOKIE_SECURE: "1",
      },
      warn: () => {},
    })
    expect(config.AUTH_MODE).toBe("session")
    expect(config.AUTH_HEADER_TRUSTED_PROXY).toBe("172.18.0.7/32")
    expect(config.AUTHENTIK_END_SESSION_URL).toContain("https://")
    expect(() =>
      loadEnv({
        source: { ...HEADER_ENV, AUTH_MODE: "session", AUTH_HEADER_TRUSTED_PROXY: "nope" },
        warn: () => {},
      }),
    ).toThrow(/IP address or CIDR/)
  })

  it("fails closed on an unknown mode in production and warns in development", () => {
    expect(() =>
      loadEnv({ source: { ...HEADER_ENV, AUTH_MODE: "gard" }, warn: () => {} }),
    ).toThrow(/AUTH_MODE must be session, basic or header/)
    const warnings: string[] = []
    const config = loadEnv({
      source: { AUTH_MODE: "gard", OPENCHAT_PASSWORD: "dev" },
      warn: (message) => warnings.push(message),
    })
    expect(config.AUTH_MODE).toBe("session")
    expect(warnings.some((entry) => entry.includes("AUTH_MODE is unknown"))).toBe(true)
  })

  it("validates the optional admin external identity", () => {
    const config = makeConfig({ OPENCHAT_ADMIN_EXTERNAL_ID: " uid-abc.123 " })
    expect(config.OPENCHAT_ADMIN_EXTERNAL_ID).toBe("uid-abc.123")
    expect(() => makeConfig({ OPENCHAT_ADMIN_EXTERNAL_ID: "uid with space" })).toThrow(
      /OPENCHAT_ADMIN_EXTERNAL_ID/,
    )
    // One alphabet with the store and the header reader: no comma.
    expect(() => makeConfig({ OPENCHAT_ADMIN_EXTERNAL_ID: "uid,other" })).toThrow(
      /OPENCHAT_ADMIN_EXTERNAL_ID/,
    )
  })

  it("reads a bounded identity only from a trusted peer", () => {
    const settings = { identityHeader: "x-authentik-uid", trustedProxy: "172.18.0.7/32" }
    const request = (value: string) =>
      new Request("https://chat.example.com/api/auth/me", {
        headers: { "x-authentik-uid": value },
      })
    expect(readTrustedIdentity(request(" abc.123 "), settings, "172.18.0.7")).toBe("abc.123")
    expect(readTrustedIdentity(request("abc"), settings, "172.18.0.6")).toBeNull()
    expect(readTrustedIdentity(request("abc"), settings, undefined)).toBeNull()
    // A client-supplied X-Forwarded-For can never promote an untrusted peer.
    expect(
      readTrustedIdentity(
        new Request("https://chat.example.com/api/auth/me", {
          headers: { "x-authentik-uid": "abc", "x-forwarded-for": "172.18.0.7" },
        }),
        settings,
        "203.0.113.9",
      ),
    ).toBeNull()
    expect(readTrustedIdentity(request("   "), settings, "172.18.0.7")).toBeNull()
    expect(readTrustedIdentity(request("a,b"), settings, "172.18.0.7")).toBeNull()
    // Newlines/control bytes are rejected by the Headers API before they reach
    // the BFF; the reader still guards them in case a runtime passes them through.
    expect(readTrustedIdentity(request("x".repeat(257)), settings, "172.18.0.7")).toBeNull()
  })

  it("reads the group claim only from the trusted peer and matches exactly", () => {
    const settings = { identityHeader: "x-authentik-uid", trustedProxy: "172.18.0.7/32" }
    const groupsRequest = (value: string) =>
      new Request("https://chat.example.com/api/auth/me", {
        headers: { "x-authentik-groups": value },
      })
    const read = (value: string, peer: string | null = "172.18.0.7") =>
      readTrustedGroups(groupsRequest(value), settings, peer ?? undefined)

    expect(read(" staff , Project-X ")).toEqual(["staff", "Project-X"])
    // Same direct-peer rule as the identity header: no XFF promotion.
    expect(read("staff", "172.18.0.6")).toEqual([])
    expect(read("staff", null)).toEqual([])
    // Exact and case-sensitive: a near-match grants nothing.
    expect(matchedSignupGroup(read("STAFF"), ["staff"])).toBeNull()
    expect(matchedSignupGroup(read("staff-team"), ["staff"])).toBeNull()
    expect(matchedSignupGroup(read("other,staff"), ["admin", "staff"])).toBe("staff")
    expect(matchedSignupGroup(read(""), ["staff"])).toBeNull()
    // Malformed entries are dropped; the rest still parse.
    expect(read(`staff,,${"x".repeat(129)},ok`)).toEqual(["staff", "ok"])
    // Bounded: the count caps, and an oversized header is refused whole.
    const many = Array.from({ length: 100 }, (_, index) => `g${index}`).join(",")
    expect(read(many)).toHaveLength(64)
    const huge = Array.from({ length: 100 }, (_, index) => `g${index}-${"x".repeat(80)}`).join(",")
    expect(huge.length).toBeGreaterThan(8192)
    expect(read(huge)).toEqual([])
  })

  it("takes the Authentik email only from the trusted gate when it is one address", () => {
    const settings = { identityHeader: "x-authentik-uid", trustedProxy: "172.18.0.7/32" }
    const request = (value: string) =>
      new Request("https://chat.example.com/api/auth/me", {
        headers: { "x-authentik-email": value },
      })
    expect(readTrustedEmail(request(" User@Example.com "), settings, "172.18.0.7")).toBe(
      "User@Example.com",
    )
    expect(readTrustedEmail(request("not-an-email"), settings, "172.18.0.7")).toBeUndefined()
    expect(readTrustedEmail(request("user@example.com"), settings, "203.0.113.9")).toBeUndefined()
    expect(readTrustedEmail(request("user@example.com"), settings, undefined)).toBeUndefined()
  })

  it("validates AUTH_SIGNUP_GROUP at boot: trimmed names, no empty entry, no control bytes", () => {
    expect(parseSignupGroups(undefined)).toBe("")
    expect(parseSignupGroups("  ")).toBe("")
    expect(parseSignupGroups(" staff ")).toBe("staff")
    // Normalized and de-duplicated, order kept.
    expect(parseSignupGroups("staff, project-x,staff")).toBe("staff,project-x")
    expect(() => parseSignupGroups("staff,,admin")).toThrow(/empty group name/)
    expect(() => parseSignupGroups(",")).toThrow(/empty group name/)
    expect(() => parseSignupGroups("staff,")).toThrow(/empty group name/)
    expect(() => parseSignupGroups("staff\nadmin")).toThrow(/control characters/)
    expect(() => parseSignupGroups("x".repeat(129))).toThrow(/longer than 128/)

    // The loader parses it in every mode; only header mode uses it.
    const config = loadEnv({
      source: { ...HEADER_ENV, AUTH_SIGNUP_GROUP: " staff , project-x " },
      warn: () => {},
    })
    expect(config.AUTH_SIGNUP_GROUP).toBe("staff,project-x")
    expect(() =>
      loadEnv({ source: { ...HEADER_ENV, AUTH_SIGNUP_GROUP: "staff,,admin" }, warn: () => {} }),
    ).toThrow(/empty group name/)
  })
})
