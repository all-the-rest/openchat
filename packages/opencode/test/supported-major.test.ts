import { describe, expect, it } from "vitest"
import {
  matchesSupportedMajor,
  OPENCODE_CLIENT_RANGE,
  SUPPORTED_OPENCODE_MAJOR,
  SUPPORTED_OPENCODE_MAJOR_LABEL,
} from "../src/index"

const CARET_RANGE = /^\^(\d+)\.(\d+)\.(\d+)$/

describe("supported OpenCode major", () => {
  it("derives the supported major from the range", () => {
    expect(OPENCODE_CLIENT_RANGE).toMatch(CARET_RANGE)
    expect(SUPPORTED_OPENCODE_MAJOR).toBe(2)
    expect(SUPPORTED_OPENCODE_MAJOR).toBe(Number(CARET_RANGE.exec(OPENCODE_CLIENT_RANGE)?.[1]))
    expect(SUPPORTED_OPENCODE_MAJOR_LABEL).toBe("2")
  })

  it("accepts a host on the same major", () => {
    expect(matchesSupportedMajor("2.3.0")).toBe(true)
  })

  it("accepts a minor or patch skew", () => {
    expect(matchesSupportedMajor("2.4.0")).toBe(true)
    expect(matchesSupportedMajor("2.3.7")).toBe(true)
    expect(matchesSupportedMajor("2.10.0")).toBe(true)
  })

  it("rejects a host on another major", () => {
    expect(matchesSupportedMajor("3.0.0")).toBe(false)
    expect(matchesSupportedMajor("1.9.0")).toBe(false)
  })

  it("rejects a malformed version", () => {
    expect(matchesSupportedMajor("")).toBe(false)
    expect(matchesSupportedMajor("dev")).toBe(false)
  })
})
