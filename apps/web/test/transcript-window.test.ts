import { describe, expect, it } from "vitest"
import {
  estimateMessageHeight,
  tailWindow,
  windowAroundIndex,
  windowForScroll,
} from "../src/chat/transcript-window"

const heights = Array.from({ length: 500 }, (_, index) => (index % 2 === 0 ? 60 : 300))

describe("transcript window math (#92)", () => {
  it("keeps the tail bounded and preserves the total scroll extent with spacers", () => {
    const tail = tailWindow(heights)
    expect(tail.end).toBe(500)
    expect(tail.start).toBeGreaterThan(400)
    expect(tail.bottomHeight).toBe(0)
    expect(tail.topHeight).toBeGreaterThan(0)
    // Spacer + mounted rows + gap reconstruct the original extent.
    const mounted = heights.slice(tail.start, tail.end).reduce((sum, height) => sum + height + 24, 0) - 24
    expect(tail.topHeight + 24 + mounted).toBe(
      heights.reduce((sum, height) => sum + height + 24, 0) - 24,
    )
  })

  it("windows around the visible rows while scrolling with both spacers", () => {
    const total = heights.reduce((sum, height) => sum + height + 24, 0) - 24
    const middle = windowForScroll(heights, total / 2, 800)
    expect(middle.start).toBeGreaterThan(0)
    expect(middle.end).toBeLessThan(500)
    expect(middle.end - middle.start).toBeLessThan(40)
    expect(middle.topHeight).toBeGreaterThan(0)
    expect(middle.bottomHeight).toBeGreaterThan(0)
    expect(middle.end - middle.start).toBeGreaterThan(0)
  })

  it("centres a deep link target and clamps to the ends", () => {
    const first = windowAroundIndex(heights, 0)
    expect(first.start).toBe(0)
    expect(first.topHeight).toBe(0)
    expect(first.end).toBeLessThan(20)
    const last = windowAroundIndex(heights, 499)
    expect(last.end).toBe(500)
    expect(last.bottomHeight).toBe(0)
    expect(last.start).toBeGreaterThan(480)
    expect(estimateMessageHeight("user", 100)).toBeLessThan(
      estimateMessageHeight("assistant", 100),
    )
  })
})
