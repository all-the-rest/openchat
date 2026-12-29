import assert from "node:assert/strict"
import test from "node:test"
import { openchatScheduleInstant } from "./bridge.js"

test("local schedule instants preserve the browser clock across server timezones", () => {
  const original = process.env.TZ
  try {
    process.env.TZ = "Europe/Vienna"
    const winter = openchatScheduleInstant("2027-01-05T19:00")
    const summer = openchatScheduleInstant("2027-07-05T19:00")
    assert.equal(winter, "2027-01-05T19:00+01:00")
    assert.equal(summer, "2027-07-05T19:00+02:00")
    assert.equal(openchatScheduleInstant("2027-01-05T19:00:12.123Z"), "2027-01-05T19:00:12.123Z")
    assert.equal(openchatScheduleInstant("2027-07-05T19:00-03:30"), "2027-07-05T19:00-03:30")
    // Spring gap is not a real wall clock; fall overlap uses the browser's
    // earlier instant. An explicit offset can select the later instant.
    assert.equal(openchatScheduleInstant("2027-03-28T02:30"), null)
    assert.equal(openchatScheduleInstant("2027-10-31T02:30"), "2027-10-31T02:30+02:00")
    assert.equal(openchatScheduleInstant("2027-10-31T02:30+01:00"), "2027-10-31T02:30+01:00")
    assert.equal(openchatScheduleInstant("invalid"), null)

    process.env.TZ = "UTC"
    assert.equal(new Date(winter).toISOString(), "2027-01-05T18:00:00.000Z")
    assert.equal(new Date(summer).toISOString(), "2027-07-05T17:00:00.000Z")
    assert.equal(openchatScheduleInstant("2027-07-05T19:00"), "2027-07-05T19:00+00:00")
    process.env.TZ = "America/St_Johns"
    assert.equal(openchatScheduleInstant("2027-01-05T19:00"), "2027-01-05T19:00-03:30")
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
})
