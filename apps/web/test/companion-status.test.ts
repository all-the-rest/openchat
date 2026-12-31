import { describe, expect, it } from "vitest"
import { companionStatus } from "../src/companion/companion-status"

describe("companionStatus", () => {
  it("reports waiting for pending input, even while the session is paused", () => {
    expect(companionStatus({ waitingForInput: true })).toBe("waiting")
    expect(companionStatus({ paused: true, waitingForInput: true })).toBe("waiting")
    expect(companionStatus({ paused: false, waitingForInput: true })).toBe("waiting")
  })

  it("reports paused from the session pause flag", () => {
    expect(companionStatus({ paused: true })).toBe("paused")
    expect(companionStatus({ paused: true, waitingForInput: false })).toBe("paused")
  })

  it("reports active only when both signals are known and clear", () => {
    expect(companionStatus({ paused: false, waitingForInput: false })).toBe("active")
  })

  it("stays unknown while any signal is unknown instead of guessing", () => {
    expect(companionStatus()).toBeUndefined()
    // No session row: pause is unknown.
    expect(companionStatus({ waitingForInput: false })).toBeUndefined()
    // Approvals queue unloaded or failed: waiting is unknown, so "active"
    // would overclaim even with a known non-paused session.
    expect(companionStatus({ paused: false })).toBeUndefined()
  })
})
