import { describe, expect, it } from "vitest"
import { sharesOneHansIdentity } from "../src/principal-isolation"

/**
 * #187: without the SSO header Hans sees one service user for every account.
 * One account may use that identity; a second one is refused at boot and on
 * invite acceptance / re-enable.
 */
describe("Hans identity isolation", () => {
  const base = {
    backendMode: "hans" as const,
    mode: "header" as const,
    ssoHeader: "",
  }

  it("refuses a second enabled account without the SSO header", () => {
    expect(sharesOneHansIdentity({ ...base, enabledAccounts: 2 })).toBe(true)
    expect(sharesOneHansIdentity({ ...base, enabledAccounts: 1 })).toBe(false)
  })

  it("allows many accounts when the header or another backend is in use", () => {
    expect(
      sharesOneHansIdentity({ ...base, ssoHeader: "X-OpenChat-User", enabledAccounts: 5 }),
    ).toBe(false)
    expect(sharesOneHansIdentity({ ...base, backendMode: "fake", enabledAccounts: 5 })).toBe(false)
    expect(sharesOneHansIdentity({ ...base, backendMode: "live", enabledAccounts: 5 })).toBe(false)
    // Basic mode has one identity by definition, not one per account.
    expect(sharesOneHansIdentity({ ...base, mode: "basic", enabledAccounts: 5 })).toBe(false)
  })
})
