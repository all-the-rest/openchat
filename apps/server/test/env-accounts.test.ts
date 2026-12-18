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

  it("does not validate the admin email in Basic mode", () => {
    // Basic never reads the admin identity; the documented rollback must not
    // be blocked by a leftover value.
    const config = loadEnv({
      source: { ...CREDENTIALS, AUTH_MODE: "basic", OPENCHAT_ADMIN_EMAIL: "not an address" },
      warn: () => {},
    })
    expect(config.AUTH_MODE).toBe("basic")
  })
})

describe("account store directory", () => {
  it("defaults beside the workspace, never inside the agent-shared chats tree", () => {
    const config = loadEnv({
      source: { ...CREDENTIALS, WORKSPACE_DIR: "/workspace" },
      warn: () => {},
    })
    expect(config.ACCOUNT_STORE_DIR).toBe("/workspace/.accounts")
  })

  it("honours ACCOUNT_STORE_DIR", () => {
    const config = loadEnv({
      source: { ...CREDENTIALS, ACCOUNT_STORE_DIR: "/accounts" },
      warn: () => {},
    })
    expect(config.ACCOUNT_STORE_DIR).toBe("/accounts")
  })
})

describe("legacy account import opt-out", () => {
  const imported = (value?: string): boolean =>
    loadEnv({
      source: value === undefined ? CREDENTIALS : { ...CREDENTIALS, OPENCHAT_ACCOUNTS_IMPORT: value },
      warn: () => {},
    }).OPENCHAT_ACCOUNTS_IMPORT

  it("imports by default", () => {
    expect(imported()).toBe(true)
    expect(imported("on")).toBe(true)
    expect(imported("1")).toBe(true)
  })

  it("is off only for an explicit off value", () => {
    for (const value of ["off", "OFF", "0", "false", "no"]) {
      expect(imported(value), value).toBe(false)
    }
  })
})
