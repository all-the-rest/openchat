import { describe, expect, it } from "vitest"
import {
  INTERNAL_PRINCIPAL_ASSERTION_HEADER,
  INTERNAL_PRINCIPAL_MAX_CHARS,
  INTERNAL_PRINCIPAL_SESSION_HEADER,
  INTERNAL_PRINCIPAL_SKEW_SECONDS,
  INTERNAL_PRINCIPAL_TS_HEADER,
  INTERNAL_PRINCIPAL_USER_HEADER,
  checkInternalPrincipal,
  internalPrincipalHeaders,
  internalPrincipalPayload,
  signInternalPrincipal,
} from "../src/internal-principal"

const SECRET = `internal-${"s".repeat(40)}`
const NOW = 1_800_000_000

function headersOf(record: Record<string, string>) {
  return (name: string) => record[name]
}

function signed(
  overrides: {
    scope?: string
    user?: string
    session?: string
    timestamp?: number
    secret?: string
  } = {},
): Record<string, string> {
  return internalPrincipalHeaders(
    overrides.secret ?? SECRET,
    overrides.scope ?? "memory",
    {
      user: overrides.user ?? "u_alice",
      ...(overrides.session !== undefined ? { session: overrides.session } : {}),
    },
    overrides.timestamp ?? NOW,
  )
}

function check(record: Record<string, string>, scope = "memory", nowSeconds = NOW) {
  return checkInternalPrincipal({ secret: SECRET, scope, header: headersOf(record), nowSeconds })
}

describe("internal principal envelope", () => {
  it("round-trips a signed user and session", () => {
    expect(check(signed({ session: "ses_1" }))).toEqual({
      ok: true,
      principal: { user: "u_alice", session: "ses_1" },
    })
    expect(check(signed())).toEqual({ ok: true, principal: { user: "u_alice" } })
  })

  it("signs every field: payload is newline-delimited and versioned", () => {
    expect(
      internalPrincipalPayload({ timestamp: 7, scope: "memory", user: "u_a", session: "s" }),
    ).toBe("openchat-internal-principal-v1\n7\nmemory\nu_a\ns")
  })

  it("refuses a missing header set", () => {
    expect(check({})).toEqual({ ok: false, reason: "missing" })
  })

  it.each([
    ["a partial set", { [INTERNAL_PRINCIPAL_USER_HEADER]: "u_alice" }, "invalid"],
    ["an empty user", { ...signed(), [INTERNAL_PRINCIPAL_USER_HEADER]: "" }, "invalid"],
    [
      "an overlong user",
      { ...signed(), [INTERNAL_PRINCIPAL_USER_HEADER]: "u".repeat(INTERNAL_PRINCIPAL_MAX_CHARS + 1) },
      "invalid",
    ],
    [
      "a non-numeric timestamp",
      { ...signed(), [INTERNAL_PRINCIPAL_TS_HEADER]: "soon" },
      "invalid",
    ],
    [
      "a short assertion",
      { ...signed(), [INTERNAL_PRINCIPAL_ASSERTION_HEADER]: "abcd" },
      "invalid",
    ],
  ])("refuses %s", (_label, record, reason) => {
    expect(check(record)).toEqual({ ok: false, reason })
  })

  it("refuses a tampered user, session or timestamp", () => {
    const base = signed({ session: "ses_1" })
    expect(
      check({ ...base, [INTERNAL_PRINCIPAL_USER_HEADER]: "u_bob" }),
    ).toEqual({ ok: false, reason: "forged" })
    expect(
      check({ ...base, [INTERNAL_PRINCIPAL_SESSION_HEADER]: "ses_2" }),
    ).toEqual({ ok: false, reason: "forged" })
    expect(
      check({ ...base, [INTERNAL_PRINCIPAL_TS_HEADER]: String(NOW + 1) }),
    ).toEqual({ ok: false, reason: "forged" })
  })

  it("refuses another scope or another token", () => {
    expect(check(signed(), "documents")).toEqual({ ok: false, reason: "forged" })
    expect(check(signed({ secret: `other-${"t".repeat(40)}` }))).toEqual({
      ok: false,
      reason: "forged",
    })
  })

  it("refuses a stale assertion outside the skew window", () => {
    const record = signed()
    expect(check(record, "memory", NOW + INTERNAL_PRINCIPAL_SKEW_SECONDS)).toMatchObject({
      ok: true,
    })
    expect(check(record, "memory", NOW + INTERNAL_PRINCIPAL_SKEW_SECONDS + 1)).toEqual({
      ok: false,
      reason: "stale",
    })
    expect(check(record, "memory", NOW - INTERNAL_PRINCIPAL_SKEW_SECONDS - 1)).toEqual({
      ok: false,
      reason: "stale",
    })
  })

  it("never echoes a field in the payload", () => {
    const claim = { timestamp: NOW, scope: "memory", user: "u_a", session: "s" }
    expect(signInternalPrincipal(SECRET, claim)).toMatch(/^[0-9a-f]{64}$/)
  })
})
