import { describe, expect, it } from "vitest"
import { googleSetupGuideSeat } from "../src/apps/GoogleSetupGuide"

describe("Google setup guide overlay seat", () => {
  const copy = {
    bodyText: "body",
    headingText: "heading",
    stepProjectText: "project",
    stepConsentText: "consent",
    stepClientText: "client",
    stepEnvText: "environment",
  }

  it("bounds the overlay and keeps oversized copy in the visible DOM fallback", () => {
    expect(googleSetupGuideSeat(copy, 332)).toBe(143)
    expect(googleSetupGuideSeat({ ...copy, stepEnvText: "x".repeat(2_000) }, 332)).toBeNull()
    expect(googleSetupGuideSeat(copy, Number.NaN)).toBeNull()
  })

  it("budgets the seat from the measured wrapper width", () => {
    const longCopy = { ...copy, stepEnvText: "x".repeat(500) }
    const wide = googleSetupGuideSeat(longCopy, 710)
    const sidebar = googleSetupGuideSeat(longCopy, 640)
    const narrow = googleSetupGuideSeat(longCopy, 600)
    expect(wide).not.toBeNull()
    expect(sidebar).toBeGreaterThanOrEqual(wide!)
    expect(narrow).toBeGreaterThanOrEqual(sidebar!)
    const boundary = { ...copy, stepEnvText: "x".repeat(78) }
    expect(googleSetupGuideSeat(boundary, 710)).toBe(163)
    expect(googleSetupGuideSeat(boundary, 820)).toBe(143)
  })
})
