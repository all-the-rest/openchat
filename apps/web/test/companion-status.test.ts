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

  it("reports active only when a session says it is not paused", () => {
    expect(companionStatus({ paused: false })).toBe("active")
    expect(companionStatus({ paused: false, waitingForInput: false })).toBe("active")
  })

  it("stays unknown without a session answer instead of guessing", () => {
    expect(companionStatus()).toBeUndefined()
    expect(companionStatus({ waitingForInput: false })).toBeUndefined()
  })
})
