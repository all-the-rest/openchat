import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"

/** Every source needs one credential; the rules themselves live in env-auth. */
const CREDENTIALS = { OPENCHAT_PASSWORD: "dev-password" }

describe("admin email", () => {
  it("derives <user>@localhost from OPENCHAT_USER when unset", () => {
    expect(loadEnv({ source: CREDENTIALS, warn: () => {} }).OPENCHAT_ADMIN_EMAIL).toBe(
      "owner@localhost",
    )
    expect(
      loadEnv({ source: { ...CREDENTIALS, OPENCHAT_USER: "flo" }, warn: () => {} })
        .OPENCHAT_ADMIN_EMAIL,
    ).toBe("flo@localhost")
  })

  it("normalizes an explicit address and prefers it over the derivation", () => {
    expect(
      loadEnv({
        source: { ...CREDENTIALS, OPENCHAT_USER: "flo", OPENCHAT_ADMIN_EMAIL: "  Owner@Example.COM " },
        warn: () => {},
      }).OPENCHAT_ADMIN_EMAIL,
    ).toBe("owner@example.com")
  })

  it("refuses a value that is not one address without echoing it", () => {
    let message = ""
    try {
      loadEnv({
        source: { ...CREDENTIALS, OPENCHAT_ADMIN_EMAIL: "not an address" },
        warn: () => {},
      })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("OPENCHAT_ADMIN_EMAIL")
    expect(message).not.toContain("not an address")
  })

  it("names OPENCHAT_ADMIN_EMAIL when OPENCHAT_USER cannot form the derived address", () => {
    expect(() =>
      loadEnv({ source: { ...CREDENTIALS, OPENCHAT_USER: "bad user" }, warn: () => {} }),
    ).toThrow(/OPENCHAT_ADMIN_EMAIL/)
  })
})
