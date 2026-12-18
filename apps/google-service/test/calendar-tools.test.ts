import { describe, expect, it } from "vitest"
import type { Auditor } from "../src/audit"
import { GoogleApiClient } from "../src/google/client"
import { CalendarApi } from "../src/google/calendar-api"
import {
  callCalendarTool,
  CALENDAR_TOOLS,
  type CalendarToolDeps,
} from "../src/mcp/calendar-tools"
import { FixedWindowThrottle } from "../src/throttle"

/**
 * Calendar tools against a stub `fetch`: validation before any Google call,
 * exact URL/method/body shapes, patch-only updates and bounded results.
 */

interface Call {
  url: string
  init: RequestInit | undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

interface Harness {
  deps: CalendarToolDeps
  calls: Call[]
  tokenCalls: () => number
  audit: string[]
}

function harness(
  responder: (call: Call) => Response = () => json({ id: "e1" }),
  options: { timeZone?: string } = {},
): Harness {
  const calls: Call[] = []
  const client = new GoogleApiClient({
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      calls.push(call)
      return responder(call)
    },
    calendarBase: "https://calendar.test",
    throttle: new FixedWindowThrottle({ limit: 1000, windowMs: 60_000 }),
  })
  let tokenCalls = 0
  const audit: string[] = []
  return {
    deps: {
      tokens: {
        accessToken: async () => {
          tokenCalls += 1
          return "access-1"
        },
      },
      calendar: new CalendarApi(client),
      config: {
        allowDirectSend: false,
        defaultTimeZone: options.timeZone ?? "Europe/Vienna",
      },
      audit: ((area, result) => audit.push(`${area} ${result}`)) as Auditor,
    },
    calls,
    tokenCalls: () => tokenCalls,
    audit,
  }
}

function sentBody(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe("Calendar tool surface", () => {
  it("advertises five tools with honest annotations", () => {
    expect(CALENDAR_TOOLS.map((tool) => tool.name)).toEqual([
      "list_calendars",
      "list_events",
      "create_event",
      "update_event",
      "delete_event",
    ])
    const byName = new Map(CALENDAR_TOOLS.map((tool) => [tool.name, tool]))
    expect(byName.get("list_events")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
    })
    expect(byName.get("delete_event")?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
    })
    expect(byName.get("update_event")?.annotations?.destructiveHint).toBe(false)
  })
})

describe("Calendar tools validate before any Google call", () => {
  const cases: Array<[string, unknown]> = [
    ["list_calendars", { extra: true }],
    ["list_events", { timeMax: "2026-02-01T00:00Z" }],
    ["list_events", { timeMin: "2026-01-05T10:00", timeMax: "2026-06-01T00:00Z" }],
    ["list_events", { timeMin: "2026-06-01T00:00Z", timeMax: "2026-01-05T10:00Z" }],
    ["list_events", { timeMin: "2026-01-01T00:00Z", timeMax: "2027-06-01T00:00Z" }],
    ["list_events", { timeMin: "2026-01-01T00:00Z", timeMax: "2026-02-01T00:00Z", maxResults: 101 }],
    ["create_event", { start: "2026-01-05" }],
    ["create_event", { summary: "s", start: "not-a-date" }],
    ["create_event", { summary: "s", start: "2026-01-05", end: "2026-01-05" }],
    ["create_event", { summary: "s", start: "2026-01-05", end: "2026-01-05T10:00Z" }],
    ["create_event", { summary: "s", start: "2026-01-05", attendees: ["nope"] }],
    ["create_event", { summary: "s", start: "2026-01-05", reminders: [{ method: "sms", minutes: 5 }] }],
    ["create_event", { summary: "s", start: "2026-01-05", reminders: [{ method: "popup", minutes: -1 }] }],
    ["create_event", { summary: "s", start: "2026-01-05", description: "a\u0000b" }],
    [
      "create_event",
      {
        summary: "s",
        start: "2026-01-05",
        reminders: Array.from({ length: 6 }, () => ({ method: "popup", minutes: 5 })),
      },
    ],
    [
      "create_event",
      {
        summary: "s",
        start: "2026-01-05",
        // Two comma lists of 60: each entry is legal, the flattened 120 is not.
        attendees: [
          Array.from({ length: 60 }, (_, i) => `a${i}@example.com`).join(","),
          Array.from({ length: 60 }, (_, i) => `b${i}@example.com`).join(","),
        ],
      },
    ],
    ["update_event", { eventId: "e1" }],
    ["update_event", { description: "x" }],
    ["update_event", { eventId: "e1", start: "2026-01-05T12:00Z", end: "2026-01-05T11:00Z" }],
    ["delete_event", {}],
  ]
  it.each(cases)("%s refuses %j without a token call", async (name, args) => {
    const h = harness()
    const result = await callCalendarTool(name, args, h.deps)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^invalid_request: /)
    expect(h.tokenCalls()).toBe(0)
    expect(h.calls).toHaveLength(0)
  })
})

describe("list_calendars", () => {
  it("asks for bounded fields and keeps only the display fields", async () => {
    const h = harness(() =>
      json({
        items: [
          {
            id: "owner@example.com",
            summary: "Owner",
            primary: true,
            timeZone: "Europe/Vienna",
            accessRole: "owner",
            etag: "drop-me",
            backgroundColor: "#fff",
          },
        ],
      }),
    )
    const result = await callCalendarTool("list_calendars", {}, h.deps)
    expect(JSON.parse(result.text)).toEqual({
      calendars: [
        {
          id: "owner@example.com",
          summary: "Owner",
          primary: true,
          timeZone: "Europe/Vienna",
          accessRole: "owner",
        },
      ],
    })
    const url = new URL(h.calls[0]!.url)
    expect(url.pathname).toBe("/calendar/v3/users/me/calendarList")
    expect(url.searchParams.get("fields")).toBe("items(id,summary,primary,timeZone,accessRole)")
    expect(url.searchParams.get("maxResults")).toBe("250")
  })
})

describe("list_events", () => {
  it("sends the bounded expanded query and returns bounded rows", async () => {
    const h = harness(() =>
      json({
        items: [
          {
            id: "e1",
            summary: "Standup",
            status: "confirmed",
            start: { dateTime: "2026-01-05T09:00:00+01:00" },
            end: { dateTime: "2026-01-05T09:15:00+01:00" },
            location: "Room 1",
            attendees: [{ email: "a@example.com" }, { email: "b@example.com" }],
            description: "drop-me",
          },
        ],
      }),
    )
    const result = await callCalendarTool(
      "list_events",
      { timeMin: "2026-01-01T00:00:00Z", timeMax: "2026-02-01T00:00:00Z" },
      h.deps,
    )
    expect(JSON.parse(result.text)).toEqual({
      events: [
        {
          id: "e1",
          summary: "Standup",
          status: "confirmed",
          start: "2026-01-05T09:00:00+01:00",
          end: "2026-01-05T09:15:00+01:00",
          location: "Room 1",
          attendees: 2,
        },
      ],
    })
    const url = new URL(h.calls[0]!.url)
    expect(url.pathname).toBe("/calendar/v3/calendars/primary/events")
    expect(url.searchParams.get("singleEvents")).toBe("true")
    expect(url.searchParams.get("orderBy")).toBe("startTime")
    expect(url.searchParams.get("timeMin")).toBe("2026-01-01T00:00:00Z")
    expect(url.searchParams.get("timeMax")).toBe("2026-02-01T00:00:00Z")
    expect(url.searchParams.get("maxResults")).toBe("25")
  })

  it("encodes a calendar id and honours maxResults", async () => {
    const h = harness(() => json({ items: [] }))
    await callCalendarTool(
      "list_events",
      {
        calendarId: "team@example.com",
        timeMin: "2026-01-01T00:00:00Z",
        timeMax: "2026-01-02T00:00:00Z",
        maxResults: 5,
      },
      h.deps,
    )
    const url = new URL(h.calls[0]!.url)
    expect(url.pathname).toBe("/calendar/v3/calendars/team%40example.com/events")
    expect(url.searchParams.get("maxResults")).toBe("5")
  })
})

describe("create_event", () => {
  it("creates an all-day event with an exclusive next-day end and no default reminders", async () => {
    const h = harness(() => json({ id: "e1", htmlLink: "https://calendar.test/e1" }))
    const result = await callCalendarTool("create_event", { summary: "Off", start: "2026-01-05" }, h.deps)
    expect(JSON.parse(result.text)).toEqual({
      ok: true,
      eventId: "e1",
      htmlLink: "https://calendar.test/e1",
    })
    const url = new URL(h.calls[0]!.url)
    expect(h.calls[0]!.init?.method).toBe("POST")
    expect(url.pathname).toBe("/calendar/v3/calendars/primary/events")
    expect(url.searchParams.get("sendUpdates")).toBe("none")
    expect(sentBody(h.calls[0]!)).toEqual({
      summary: "Off",
      start: { date: "2026-01-05" },
      end: { date: "2026-01-06" },
      reminders: { useDefault: false },
    })
  })

  it("keeps an explicit offset and defaults the end to one hour later", async () => {
    const h = harness(() => json({ id: "e1" }))
    await callCalendarTool(
      "create_event",
      { summary: "Call", start: "2026-01-05T10:00+01:00" },
      h.deps,
    )
    expect(sentBody(h.calls[0]!)).toMatchObject({
      start: { dateTime: "2026-01-05T10:00:00+01:00", timeZone: "Europe/Vienna" },
      end: { dateTime: "2026-01-05T11:00:00+01:00", timeZone: "Europe/Vienna" },
    })
  })

  it("resolves a naive time in the configured zone across DST", async () => {
    for (const [input, expected] of [
      ["2026-01-15T10:00", "2026-01-15T10:00:00+01:00"],
      ["2026-07-15T10:00", "2026-07-15T10:00:00+02:00"],
    ] as const) {
      const h = harness(() => json({ id: "e1" }))
      await callCalendarTool("create_event", { summary: "s", start: input }, h.deps)
      expect(sentBody(h.calls[0]!).start, input).toMatchObject({ dateTime: expected })
    }
  })

  it("sends reminder overrides with useDefault:false, attendees and sendUpdates", async () => {
    const h = harness(() => json({ id: "e1" }))
    await callCalendarTool(
      "create_event",
      {
        summary: "Review",
        start: "2026-01-05T10:00Z",
        end: "2026-01-05T11:00Z",
        attendees: ["a@example.com", "b@example.com"],
        reminders: [{ method: "popup", minutes: 10 }],
        sendUpdates: "all",
      },
      h.deps,
    )
    const body = sentBody(h.calls[0]!)
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [{ method: "popup", minutes: 10 }],
    })
    expect(body.attendees).toEqual([{ email: "a@example.com" }, { email: "b@example.com" }])
    expect(new URL(h.calls[0]!.url).searchParams.get("sendUpdates")).toBe("all")
  })
})

describe("update_event", () => {
  it("patches only the provided key and preserves everything else", async () => {
    const h = harness(() => json({ id: "e1" }))
    const description = "first line\nsecond line\r\nthird\twith tab"
    await callCalendarTool("update_event", { eventId: "e1", description }, h.deps)
    const call = h.calls[0]!
    expect(call.init?.method).toBe("PATCH")
    expect(new URL(call.url).pathname).toBe("/calendar/v3/calendars/primary/events/e1")
    expect(sentBody(call)).toEqual({ description })
    expect(sentBody(call)).not.toHaveProperty("attendees")
    expect(sentBody(call)).not.toHaveProperty("reminders")
    expect(sentBody(call)).not.toHaveProperty("start")
    expect(sentBody(call)).not.toHaveProperty("end")
    expect(new URL(call.url).searchParams.get("sendUpdates")).toBe("none")
  })

  it("patches one side of the time range and reminder overrides when asked", async () => {
    const h = harness(() => json({ id: "e1" }))
    await callCalendarTool(
      "update_event",
      {
        eventId: "e1",
        start: "2026-01-05T10:00",
        reminders: [{ method: "email", minutes: 60 }],
        sendUpdates: "externalOnly",
      },
      h.deps,
    )
    const body = sentBody(h.calls[0]!)
    expect(body.start).toEqual({
      dateTime: "2026-01-05T10:00:00+01:00",
      timeZone: "Europe/Vienna",
    })
    expect(body).not.toHaveProperty("end")
    expect(body.reminders).toEqual({
      useDefault: false,
      overrides: [{ method: "email", minutes: 60 }],
    })
    expect(new URL(h.calls[0]!.url).searchParams.get("sendUpdates")).toBe("externalOnly")
  })

  it("clears a field with an empty string", async () => {
    const h = harness(() => json({ id: "e1" }))
    await callCalendarTool("update_event", { eventId: "e1", location: "" }, h.deps)
    expect(sentBody(h.calls[0]!)).toEqual({ location: "" })
  })
})

describe("delete_event", () => {
  it("deletes exactly one event with no guest notification by default", async () => {
    const h = harness(() => json({}))
    const result = await callCalendarTool("delete_event", { eventId: "e1" }, h.deps)
    expect(JSON.parse(result.text)).toEqual({ ok: true })
    const call = h.calls[0]!
    expect(call.init?.method).toBe("DELETE")
    expect(new URL(call.url).pathname).toBe("/calendar/v3/calendars/primary/events/e1")
    expect(new URL(call.url).searchParams.get("sendUpdates")).toBe("none")
    expect(h.audit).toEqual(["calendar deleted"])
  })

  it("forwards an explicit sendUpdates", async () => {
    const h = harness(() => json({}))
    await callCalendarTool("delete_event", { calendarId: "team@example.com", eventId: "e1", sendUpdates: "all" }, h.deps)
    const url = new URL(h.calls[0]!.url)
    expect(url.pathname).toBe("/calendar/v3/calendars/team%40example.com/events/e1")
    expect(url.searchParams.get("sendUpdates")).toBe("all")
  })
})

describe("Calendar upstream failures stay fixed and opaque", () => {
  it("maps 401 to needs_auth without the upstream body", async () => {
    const h = harness(() => json({ error: "invalid credentials owner@example.com" }, 401))
    const result = await callCalendarTool("list_calendars", {}, h.deps)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^needs_auth: /)
    expect(result.text).not.toContain("owner@example.com")
  })
})
