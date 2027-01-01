import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createScheduleRequestSchema,
  isFutureInstant,
  isValidScheduleTimezone,
  scheduleEndsMillis,
  scheduleEndsSchema,
  validateCronExpression,
} from "../src/tasks"

const valid = { prompt: "Summarise the weekly notes", ends: { after: "30 minutes" } }

describe("create schedule request", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-01T00:00:00Z"))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("accepts a one-shot duration and an instant", () => {
    expect(createScheduleRequestSchema.safeParse(valid).success).toBe(true)
    expect(
      createScheduleRequestSchema.safeParse({ prompt: "Run it", ends: { at: "2027-11-20T09:30" } })
        .success,
    ).toBe(true)
  })

  it("accepts an instant with an offset and seconds", () => {
    expect(
      scheduleEndsSchema.safeParse({ at: "2027-11-20T09:30:00Z" }).success,
    ).toBe(true)
  })

  it.each([
    ["missing prompt", { ends: { after: "5 minutes" } }],
    ["empty prompt", { prompt: "", ends: { after: "5 minutes" } }],
    ["overlong prompt", { prompt: "x".repeat(4001), ends: { after: "5 minutes" } }],
    ["missing ends", { prompt: "Run it" }],
    ["both ends", { prompt: "Run it", ends: { after: "5 minutes", at: "2027-11-20T09:30" } }],
    ["empty ends", { prompt: "Run it", ends: {} }],
    ["unknown duration unit", { prompt: "Run it", ends: { after: "5 fortnights" } }],
    ["zero duration", { prompt: "Run it", ends: { after: "0 minutes" } }],
    ["over-cap duration", { prompt: "Run it", ends: { after: "91 days" } }],
    ["over-cap weeks", { prompt: "Run it", ends: { after: "13 weeks" } }],
    ["malformed instant", { prompt: "Run it", ends: { at: "next tuesday" } }],
    ["out-of-range year", { prompt: "Run it", ends: { at: "1999-11-20T09:30" } }],
  ])("rejects %s", (_label, body) => {
    expect(createScheduleRequestSchema.safeParse(body).success).toBe(false)
  })

  it("accepts every, cron and event timings with timezone and end date", () => {
    expect(
      createScheduleRequestSchema.safeParse({ prompt: "Run it", every: "1 hour", timezone: "+02:00" })
        .success,
    ).toBe(true)
    expect(
      createScheduleRequestSchema.safeParse({
        prompt: "Run it", cron: "0 9 * * 1", timezone: "UTC", endDate: "2027-01-01T00:00",
      }).success,
    ).toBe(true)
    expect(
      createScheduleRequestSchema.safeParse({
        prompt: "Run it", event: { server: "web", event: "ping" },
      }).success,
    ).toBe(true)
  })

  it.each(["UTC", "utc", "Z", "z", "+02:00", "-05:30"])(
    "accepts UTC and fixed offset timezone %s",
    (timezone) => {
      expect(
        createScheduleRequestSchema.safeParse({ prompt: "Run it", every: "1 hour", timezone })
          .success,
      ).toBe(true)
    },
  )

  it.each([
    "Europe/Vienna",
    "Europe/Berlin",
    "America/Argentina/Buenos_Aires",
    "Etc/GMT+5",
    "Etc/GMT-14",
  ])("accepts IANA timezone %s (shape only; the host resolves it)", (timezone) => {
    expect(
      createScheduleRequestSchema.safeParse({ prompt: "Run it", every: "1 hour", timezone })
        .success,
    ).toBe(true)
  })

  it("accepts a 64-character IANA-shaped timezone at the bounded limit", () => {
    const timezone = `Europe/${"A".repeat(57)}`
    expect(timezone).toHaveLength(64)
    expect(
      createScheduleRequestSchema.safeParse({ prompt: "Run it", every: "1 hour", timezone })
        .success,
    ).toBe(true)
  })

  it("accepts cron steps, lists and ranges within Hans bounds", () => {
    expect(validateCronExpression("*/15 0-23/2 1,15 1-6 1-5")).toBe(true)
    expect(createScheduleRequestSchema.safeParse({
      prompt: "Run it", cron: "*/15 0-23/2 1,15 1-6 1-5",
    }).success).toBe(true)
    // Feb 30 has no slot: syntactically in bounds, so the contract accepts
    // it and the host remains the backstop (documented in doc 40).
    expect(validateCronExpression("0 0 30 2 *")).toBe(true)
  })

  it("checks future instants against an injected now", () => {
    // Both values are local `datetime-local` text, so pick them around the
    // same local wall-clock instant: the assertion must not depend on the
    // machine's timezone offset (CI runs UTC, dev machines do not).
    const now = Date.parse("2027-01-01T12:00")
    expect(isFutureInstant("2027-01-01T12:01", now)).toBe(true)
    expect(isFutureInstant("2027-01-01T11:59", now)).toBe(false)
    expect(isFutureInstant("not a date", now)).toBe(false)
  })

  it.each([
    ["two timings", { prompt: "Run it", every: "1 hour", cron: "0 9 * * 1" }],
    ["ends plus every", { prompt: "Run it", ends: { after: "5 minutes" }, every: "1 hour" }],
    ["iana timezone with dot-segment traversal", { prompt: "Run it", every: "1 hour", timezone: "../etc" }],
    ["iana timezone with leading slash", { prompt: "Run it", every: "1 hour", timezone: "/Europe/Vienna" }],
    ["iana timezone with trailing slash", { prompt: "Run it", every: "1 hour", timezone: "Europe/Vienna/" }],
    ["iana timezone with empty segment", { prompt: "Run it", every: "1 hour", timezone: "Europe//Vienna" }],
    ["iana timezone with embedded whitespace", { prompt: "Run it", every: "1 hour", timezone: "Europe/Vi enna" }],
    ["iana timezone starting with a digit", { prompt: "Run it", every: "1 hour", timezone: "1Europe/Vienna" }],
    ["timezone over 64 characters", { prompt: "Run it", every: "1 hour", timezone: `Europe/${"A".repeat(58)}` }],
    ["bad offset timezone", { prompt: "Run it", cron: "0 9 * * 1", timezone: "+24:00" }],
    ["endDate with one-shot", { prompt: "Run it", ends: { after: "5 minutes" }, endDate: "2027-01-01T00:00" }],
    ["endDate with event", { prompt: "Run it", event: { server: "web", event: "ping" }, endDate: "2027-01-01T00:00" }],
    ["bad cron fields", { prompt: "Run it", cron: "not a cron" }],
    ["cron with letters", { prompt: "Run it", cron: "0 9 * * MON" }],
    ["zero every", { prompt: "Run it", every: "0 minutes" }],
    ["every below the one-minute minimum", { prompt: "Run it", every: "30 seconds" }],
    ["at in the past", { prompt: "Run it", ends: { at: "2026-01-01T09:30" } }],
    ["endDate in the past", { prompt: "Run it", every: "1 hour", endDate: "2026-01-01T09:30" }],
    ["cron minute out of bounds", { prompt: "Run it", cron: "60 * * * *" }],
    ["cron hour out of bounds", { prompt: "Run it", cron: "0 24 * * *" }],
    ["cron day-of-month out of bounds", { prompt: "Run it", cron: "0 9 0 * *" }],
    ["cron month out of bounds", { prompt: "Run it", cron: "0 9 * 13 *" }],
    ["cron day-of-week out of bounds", { prompt: "Run it", cron: "0 9 * * 8" }],
    ["cron zero step", { prompt: "Run it", cron: "*/0 9 * * *" }],
    ["cron reversed range", { prompt: "Run it", cron: "0 9 * * 5-1" }],
    ["cron empty list entry", { prompt: "Run it", cron: "0,,9 * * * *" }],
    ["event without server", { prompt: "Run it", event: { event: "ping" } }],
    ["event without name", { prompt: "Run it", event: { server: "web" } }],
  ])("rejects %s timing", (_label, body) => {
    expect(createScheduleRequestSchema.safeParse(body).success).toBe(false)
  })
})

describe("schedule end condition", () => {
  it("resolves a duration against the given clock", () => {
    expect(scheduleEndsMillis({ after: "15 minutes" }, 1_000)).toBe(1_000 + 15 * 60_000)
  })

  it("parses an instant", () => {
    expect(scheduleEndsMillis({ at: "2027-11-20T09:30:00Z" }, 0)).toBe(
      Date.parse("2027-11-20T09:30:00Z"),
    )
  })

  it("has no millis for an empty condition", () => {
    expect(scheduleEndsMillis({}, 1_000)).toBeUndefined()
  })
})

describe("isValidScheduleTimezone", () => {
  it.each([
    "UTC",
    "utc",
    "Z",
    "z",
    "+02:00",
    "-05:30",
    "Europe/Vienna",
    "America/Argentina/Buenos_Aires",
    "Etc/GMT+5",
  ])("accepts %s", (value) => {
    expect(isValidScheduleTimezone(value)).toBe(true)
  })

  it.each([
    "../etc",
    "/Europe/Vienna",
    "Europe/Vienna/",
    "Europe//Vienna",
    "Europe/Vienna ",
    "Europe/Vi enna",
    "1Europe/Vienna",
    "Europe.Vienna",
    "+24:00",
    `Europe/${"A".repeat(58)}`,
    "",
  ])("rejects %s", (value) => {
    expect(isValidScheduleTimezone(value)).toBe(false)
  })
})
