import { describe, expect, it } from "vitest"
import {
  DEFAULT_TIME_ZONE,
  defaultEventEnd,
  eventTimeKey,
  isValidTimeZone,
  parseBoundInstant,
  parseEventTime,
} from "../src/time"

describe("time zone validity", () => {
  it("accepts IANA names and refuses garbage", () => {
    expect(isValidTimeZone(DEFAULT_TIME_ZONE)).toBe(true)
    expect(isValidTimeZone("UTC")).toBe(true)
    expect(isValidTimeZone("Mars/Olympus")).toBe(false)
    expect(isValidTimeZone("")).toBe(false)
  })
})

describe("parseEventTime: date-only", () => {
  it("keeps a valid date and refuses impossible ones", () => {
    expect(parseEventTime("2026-01-05")).toEqual({ kind: "date", date: "2026-01-05" })
    expect(parseEventTime("2024-02-29")).toEqual({ kind: "date", date: "2024-02-29" })
    for (const bad of ["2026-02-30", "2025-02-29", "2026-13-01", "2026-00-10", "2026-1-5", ""]) {
      expect(parseEventTime(bad), bad).toBeNull()
    }
  })
})

describe("parseEventTime: offset date-times", () => {
  it("keeps an explicit offset and normalizes to seconds", () => {
    expect(parseEventTime("2026-01-05T10:00+01:00")).toEqual({
      kind: "dateTime",
      dateTime: "2026-01-05T10:00:00+01:00",
      timeZone: DEFAULT_TIME_ZONE,
    })
    expect(parseEventTime("2026-07-05T10:00:30Z")).toEqual({
      kind: "dateTime",
      dateTime: "2026-07-05T10:00:30Z",
      timeZone: DEFAULT_TIME_ZONE,
    })
  })

  it("refuses impossible fields and offsets", () => {
    for (const bad of [
      "2026-01-05T24:00+01:00",
      "2026-01-05T10:60+01:00",
      "2026-01-05T10:00+15:00",
      "2026-01-05T10:00+01:60",
      "2026-02-30T10:00Z",
      " 2026-01-05T10:00Z",
      "2026-01-05T10:00Z ",
    ]) {
      expect(parseEventTime(bad), bad).toBeNull()
    }
  })
})

describe("parseEventTime: naive date-times in Europe/Vienna", () => {
  it("uses the winter offset (+01:00)", () => {
    expect(parseEventTime("2026-01-15T10:00")?.kind).toBe("dateTime")
    expect(parseEventTime("2026-01-15T10:00")).toMatchObject({
      dateTime: "2026-01-15T10:00:00+01:00",
    })
  })

  it("uses the summer offset (+02:00)", () => {
    expect(parseEventTime("2026-07-15T10:00")).toMatchObject({
      dateTime: "2026-07-15T10:00:00+02:00",
    })
  })

  it("switches across the spring-forward day", () => {
    // 2026-03-29: 02:00 CET jumps to 03:00 CEST.
    expect(parseEventTime("2026-03-29T01:30")).toMatchObject({
      dateTime: "2026-03-29T01:30:00+01:00",
    })
    expect(parseEventTime("2026-03-29T12:00")).toMatchObject({
      dateTime: "2026-03-29T12:00:00+02:00",
    })
    // The skipped wall time is refused, never silently shifted.
    expect(parseEventTime("2026-03-29T02:30")).toBeNull()
  })

  it("switches across the fall-back day and picks the first occurrence", () => {
    // 2026-10-25: 03:00 CEST falls back to 02:00 CET; 02:30 happens twice.
    expect(parseEventTime("2026-10-25T02:30")).toMatchObject({
      dateTime: "2026-10-25T02:30:00+02:00",
    })
    expect(parseEventTime("2026-10-25T12:00")).toMatchObject({
      dateTime: "2026-10-25T12:00:00+01:00",
    })
  })

  it("honours an injected zone", () => {
    expect(parseEventTime("2026-01-15T10:00", "UTC")).toMatchObject({
      dateTime: "2026-01-15T10:00:00Z",
    })
  })
})

describe("event ordering and defaults", () => {
  it("keys dates and date-times on the same axis", () => {
    const start = parseEventTime("2026-01-05T10:00Z")!
    const end = parseEventTime("2026-01-05")!
    expect(eventTimeKey(end)).toBeLessThan(eventTimeKey(start))
  })

  it("defaults a date-time end to one hour later, across DST", () => {
    const start = parseEventTime("2026-03-29T01:30")!
    expect(start).toMatchObject({ dateTime: "2026-03-29T01:30:00+01:00" })
    // One absolute hour crosses the jump: the wall clock reads 03:30 CEST.
    expect(defaultEventEnd(start)).toMatchObject({
      dateTime: "2026-03-29T03:30:00+02:00",
    })
  })

  it("defaults an all-day end to the next day", () => {
    const start = parseEventTime("2026-01-05")!
    expect(defaultEventEnd(start)).toEqual({ kind: "date", date: "2026-01-06" })
  })
})

describe("parseBoundInstant", () => {
  it("requires an explicit offset and refuses date-only bounds", () => {
    expect(parseBoundInstant("2026-01-05T10:00Z")).toMatchObject({
      dateTime: "2026-01-05T10:00:00Z",
      instant: Date.parse("2026-01-05T10:00:00Z"),
    })
    expect(parseBoundInstant("2026-01-05")).toBeNull()
    expect(parseBoundInstant("2026-01-05T10:00")).toBeNull()
    expect(parseBoundInstant("2026-02-30T10:00Z")).toBeNull()
  })
})
