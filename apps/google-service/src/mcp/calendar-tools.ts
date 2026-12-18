import type { Auditor } from "../audit"
import type { CalendarApi, EventTimePayload, EventWriteBody, SendUpdates } from "../google/calendar-api"
import { MAX_LIST_SPAN_MS, defaultEventEnd, eventTimeKey, parseBoundInstant, parseEventTime, sameTimeKind, type EventTime } from "../time"
import {
  argsRecord,
  attendeeEmails,
  optionalEnum,
  optionalInteger,
  optionalString,
  optionalText,
  rejectUnknownKeys,
  requireString,
} from "./args"
import { invalid, toolError, type GoogleToolConfig, type ToolCallResult, type ToolDefinition, type TokenAccess } from "./common"

/**
 * Calendar tools (#106, slice B). Every tool validates fully before it asks
 * for a token. `update_event` maps to `events.patch` only and sends just the
 * provided keys, so unspecified fields survive. Reminder objects always carry
 * `useDefault:false`; `sendUpdates` defaults to `none`. Attendee notification
 * is a host approval concern; this server only reports what it sent.
 */

export interface CalendarToolDeps {
  tokens: TokenAccess
  calendar: CalendarApi
  config: GoogleToolConfig
  audit?: Auditor
}

const MAX_UPDATE_MINUTES = 40320
const MAX_REMINDER_OVERRIDES = 5
const SEND_UPDATES = ["none", "all", "externalOnly"] as const

const ID_SCHEMA = { type: "string", minLength: 1, maxLength: 1024 } as const
const TIME_SCHEMA = { type: "string", minLength: 1, maxLength: 64 } as const
const SEND_UPDATES_SCHEMA = { type: "string", enum: [...SEND_UPDATES] } as const
const REMINDER_SCHEMA = {
  type: "object",
  properties: {
    method: { type: "string", enum: ["popup", "email"] },
    minutes: { type: "integer", minimum: 0, maximum: MAX_UPDATE_MINUTES },
  },
  required: ["method", "minutes"],
  additionalProperties: false,
} as const
const ATTENDEES_SCHEMA = {
  type: "array",
  items: { type: "string" },
  maxItems: 100,
} as const

const READ_ONLY = { readOnlyHint: true, destructiveHint: false } as const
const WRITE = { readOnlyHint: false, destructiveHint: false } as const
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true } as const

const WRITE_FIELDS = {
  calendarId: ID_SCHEMA,
  summary: { type: "string", minLength: 1, maxLength: 500 },
  description: { type: "string", maxLength: 10000 },
  location: { type: "string", maxLength: 500 },
  start: TIME_SCHEMA,
  end: TIME_SCHEMA,
  attendees: ATTENDEES_SCHEMA,
  reminders: { type: "array", items: REMINDER_SCHEMA, maxItems: MAX_REMINDER_OVERRIDES },
  sendUpdates: SEND_UPDATES_SCHEMA,
} as const

export const CALENDAR_TOOLS: readonly ToolDefinition[] = [
  {
    name: "list_calendars",
    title: "List calendars",
    description:
      "List the owner's calendars with bounded display fields only (id, summary, primary, timeZone, accessRole).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "list_events",
    title: "List events",
    description:
      "List events from one calendar in a required time range (RFC 3339 with an offset, at most 366 days) as expanded single events ordered by start time. maxResults is bounded to 100.",
    inputSchema: {
      type: "object",
      properties: {
        calendarId: ID_SCHEMA,
        timeMin: TIME_SCHEMA,
        timeMax: TIME_SCHEMA,
        maxResults: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["timeMin", "timeMax"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "create_event",
    title: "Create an event",
    description:
      "Create one event. start/end accept an all-day date (YYYY-MM-DD), an offset date-time, or a naive date-time interpreted in the deployment time zone (Europe/Vienna by default). Reminders always override the calendar default (useDefault:false); sendUpdates defaults to none. Attendee notifications may need host approval.",
    inputSchema: {
      type: "object",
      properties: WRITE_FIELDS,
      required: ["summary", "start"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "update_event",
    title: "Update an event",
    description:
      "Patch one event: only the fields you pass are changed and everything else survives. Same time formats as create_event; reminders use useDefault:false; sendUpdates defaults to none.",
    inputSchema: {
      type: "object",
      properties: { ...WRITE_FIELDS, eventId: ID_SCHEMA },
      required: ["eventId"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "delete_event",
    title: "Delete an event",
    description:
      "Delete exactly one event. sendUpdates defaults to none, so guests are not notified unless asked.",
    inputSchema: {
      type: "object",
      properties: { calendarId: ID_SCHEMA, eventId: ID_SCHEMA, sendUpdates: SEND_UPDATES_SCHEMA },
      required: ["eventId"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
]

function readCalendarId(args: Record<string, unknown>): string {
  const id = optionalString(args, "calendarId", 1024)
  if (id === undefined) return "primary"
  if (id.length === 0) invalid("calendarId must not be empty")
  return id
}

function readTime(args: Record<string, unknown>, key: string, zone: string): EventTime {
  const parsed = parseEventTime(requireString(args, key, 64), zone)
  if (parsed === null) {
    invalid(`${key} must be an ISO 8601 date or date-time (invalid date, field or offset)`)
  }
  return parsed
}

function payload(time: EventTime): EventTimePayload {
  return time.kind === "date"
    ? { date: time.date }
    : { dateTime: time.dateTime, timeZone: time.timeZone }
}

function readSpan(args: Record<string, unknown>, zone: string): { start: EventTime; end: EventTime } {
  const start = readTime(args, "start", zone)
  const end = args.end === undefined ? defaultEventEnd(start) : readTime(args, "end", zone)
  if (!sameTimeKind(start, end)) invalid("start and end must both be all-day dates or both date-times")
  if (eventTimeKey(end) <= eventTimeKey(start)) invalid("end must be after start")
  return { start, end }
}

function readReminders(
  args: Record<string, unknown>,
): Array<{ method: "popup" | "email"; minutes: number }> | undefined {
  const value = args.reminders
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > MAX_REMINDER_OVERRIDES) {
    invalid(`reminders must be an array of at most ${MAX_REMINDER_OVERRIDES} entries`)
  }
  return value.map((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      invalid("reminders entries must be objects with method and minutes")
    }
    const record = entry as Record<string, unknown>
    rejectUnknownKeys(record, ["method", "minutes"])
    const method = record.method
    if (method !== "popup" && method !== "email") {
      invalid("reminders method must be popup or email")
    }
    const minutes = record.minutes
    if (
      typeof minutes !== "number" ||
      !Number.isInteger(minutes) ||
      minutes < 0 ||
      minutes > MAX_UPDATE_MINUTES
    ) {
      invalid(`reminders minutes must be an integer from 0 to ${MAX_UPDATE_MINUTES}`)
    }
    return { method, minutes }
  })
}

function sendUpdates(args: Record<string, unknown>): SendUpdates {
  return optionalEnum(args, "sendUpdates", SEND_UPDATES, "none")
}

function attendees(args: Record<string, unknown>): Array<{ email: string }> | undefined {
  const emails = attendeeEmails(args, "attendees")
  return emails === undefined ? undefined : emails.map((email) => ({ email }))
}

function ok(body: Record<string, unknown>): ToolCallResult {
  return { text: JSON.stringify(body), isError: false }
}

export async function callCalendarTool(
  name: string,
  rawArgs: unknown,
  deps: CalendarToolDeps,
): Promise<ToolCallResult> {
  try {
    const args = argsRecord(rawArgs)
    const zone = deps.config.defaultTimeZone
    switch (name) {
      case "list_calendars": {
        rejectUnknownKeys(args, [])
        const token = await deps.tokens.accessToken()
        return ok({ calendars: await deps.calendar.listCalendars(token) })
      }
      case "list_events": {
        rejectUnknownKeys(args, ["calendarId", "timeMin", "timeMax", "maxResults"])
        const calendarId = readCalendarId(args)
        const maxResults = optionalInteger(args, "maxResults", 1, 100, 25)
        const timeMin = parseBoundInstant(requireString(args, "timeMin", 64))
        const timeMax = parseBoundInstant(requireString(args, "timeMax", 64))
        if (timeMin === null) invalid("timeMin must be an RFC 3339 date-time with an offset")
        if (timeMax === null) invalid("timeMax must be an RFC 3339 date-time with an offset")
        if (timeMax.instant <= timeMin.instant) invalid("timeMax must be after timeMin")
        if (timeMax.instant - timeMin.instant > MAX_LIST_SPAN_MS) {
          invalid("the time range must span at most 366 days")
        }
        const token = await deps.tokens.accessToken()
        return ok({
          events: await deps.calendar.listEvents(token, {
            calendarId,
            timeMin: timeMin.dateTime,
            timeMax: timeMax.dateTime,
            maxResults,
          }),
        })
      }
      case "create_event": {
        rejectUnknownKeys(args, Object.keys(WRITE_FIELDS))
        const summary = requireString(args, "summary", 500)
        const description = optionalText(args, "description", 10_000)
        const location = optionalText(args, "location", 500)
        const { start, end } = readSpan(args, zone)
        const guestList = attendees(args)
        const overrides = readReminders(args)
        const body: EventWriteBody = {
          summary,
          start: payload(start),
          end: payload(end),
          reminders: { useDefault: false, ...(overrides === undefined ? {} : { overrides }) },
          ...(description === undefined ? {} : { description }),
          ...(location === undefined ? {} : { location }),
          ...(guestList === undefined ? {} : { attendees: guestList }),
        }
        const calendarId = readCalendarId(args)
        const updates = sendUpdates(args)
        const token = await deps.tokens.accessToken()
        const event = await deps.calendar.createEvent(token, calendarId, body, updates)
        return ok({ ok: true, eventId: event.id, htmlLink: event.htmlLink })
      }
      case "update_event": {
        rejectUnknownKeys(args, [...Object.keys(WRITE_FIELDS), "eventId"])
        const calendarId = readCalendarId(args)
        const eventId = requireString(args, "eventId", 1024)
        const body: EventWriteBody = {}
        if (args.summary !== undefined) body.summary = requireString(args, "summary", 500)
        if (args.description !== undefined) {
          body.description = optionalText(args, "description", 10_000) ?? ""
        }
        if (args.location !== undefined) body.location = optionalText(args, "location", 500) ?? ""
        const start = args.start === undefined ? undefined : readTime(args, "start", zone)
        const end = args.end === undefined ? undefined : readTime(args, "end", zone)
        if (start !== undefined && end !== undefined) {
          if (!sameTimeKind(start, end)) invalid("start and end must both be all-day dates or both date-times")
          if (eventTimeKey(end) <= eventTimeKey(start)) invalid("end must be after start")
        }
        if (start !== undefined) body.start = payload(start)
        if (end !== undefined) body.end = payload(end)
        const guestList = attendees(args)
        if (guestList !== undefined) body.attendees = guestList
        const overrides = readReminders(args)
        if (overrides !== undefined) body.reminders = { useDefault: false, overrides }
        if (Object.keys(body).length === 0) invalid("update_event needs at least one field to change")
        const updates = sendUpdates(args)
        const token = await deps.tokens.accessToken()
        const event = await deps.calendar.patchEvent(token, calendarId, eventId, body, updates)
        return ok({ ok: true, eventId: event.id })
      }
      case "delete_event": {
        rejectUnknownKeys(args, ["calendarId", "eventId", "sendUpdates"])
        const calendarId = readCalendarId(args)
        const eventId = requireString(args, "eventId", 1024)
        const updates = sendUpdates(args)
        const token = await deps.tokens.accessToken()
        await deps.calendar.deleteEvent(token, calendarId, eventId, updates)
        deps.audit?.("calendar", "deleted")
        return ok({ ok: true })
      }
      default:
        return { text: "internal: unknown calendar tool", isError: true }
    }
  } catch (error) {
    return toolError(error)
  }
}
