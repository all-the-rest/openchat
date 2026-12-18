import { GOOGLE_MESSAGES, GoogleError } from "../errors"
import type { GoogleApiClient } from "./client"
import { readArray, readRecord, readString } from "./json"

/**
 * Google Calendar REST surface used by the calendar tools (#106, slice B):
 * bounded calendar list, bounded event list, create, patch and delete.
 * `events.patch` is the only update path exposed here; `events.update`
 * (which replaces the whole event and drops unspecified fields) does not
 * exist in this class. Raw `fetch` through `GoogleApiClient`, injected in
 * tests.
 */

export interface CalendarSummary {
  id: string
  summary: string | null
  primary: boolean
  timeZone: string | null
  accessRole: string | null
}

export interface EventSummary {
  id: string
  summary: string | null
  status: string | null
  start: string | null
  end: string | null
  location: string | null
  attendees: number
}

export interface EventTimePayload {
  date?: string
  dateTime?: string
  timeZone?: string
}

export interface EventWriteBody {
  summary?: string
  description?: string
  location?: string
  start?: EventTimePayload
  end?: EventTimePayload
  attendees?: Array<{ email: string }>
  reminders?: {
    useDefault: false
    overrides?: Array<{ method: "popup" | "email"; minutes: number }>
  }
}

export interface EventResult {
  id: string
  htmlLink: string | null
}

export interface ListEventsInput {
  calendarId: string
  timeMin: string
  timeMax: string
  maxResults: number
}

export type SendUpdates = "none" | "all" | "externalOnly"

const MAX_ID = 1024
const MAX_CALENDARS = 250
const MAX_EVENTS = 100

function eventResult(value: unknown): EventResult {
  const record = readRecord(value)
  const id = readString(record?.id, MAX_ID)
  if (id === null) throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
  return { id, htmlLink: readString(record?.htmlLink, 2048) }
}

export class CalendarApi {
  private readonly client: GoogleApiClient

  constructor(client: GoogleApiClient) {
    this.client = client
  }

  private calendarUrl(calendarId: string, suffix = ""): string {
    return this.client.calendarUrl(`/calendar/v3/calendars/${encodeURIComponent(calendarId)}${suffix}`)
  }

  /** Calendar list with only the display fields the tool reports. */
  async listCalendars(accessToken: string): Promise<CalendarSummary[]> {
    const url = new URL(this.client.calendarUrl("/calendar/v3/users/me/calendarList"))
    url.searchParams.set("maxResults", String(MAX_CALENDARS))
    url.searchParams.set("fields", "items(id,summary,primary,timeZone,accessRole)")
    const body = readRecord(await this.client.requestJson(url.toString(), accessToken))
    return readArray(body?.items, MAX_CALENDARS).flatMap((entry) => {
      const item = readRecord(entry)
      const id = readString(item?.id, MAX_ID)
      if (id === null) return []
      return [
        {
          id,
          summary: readString(item?.summary, 500),
          primary: item?.primary === true,
          timeZone: readString(item?.timeZone, 100),
          accessRole: readString(item?.accessRole, 50),
        },
      ]
    })
  }

  /** Expanded single events ordered by start time, bounded by the caller. */
  async listEvents(accessToken: string, input: ListEventsInput): Promise<EventSummary[]> {
    // Clamp defensively: the tool validates 1..100, the API keeps its own cap.
    const maxResults = Math.min(Math.max(input.maxResults, 1), MAX_EVENTS)
    const url = new URL(this.calendarUrl(input.calendarId, "/events"))
    url.searchParams.set("singleEvents", "true")
    url.searchParams.set("orderBy", "startTime")
    url.searchParams.set("timeMin", input.timeMin)
    url.searchParams.set("timeMax", input.timeMax)
    url.searchParams.set("maxResults", String(maxResults))
    const body = readRecord(await this.client.requestJson(url.toString(), accessToken))
    return readArray(body?.items, maxResults).flatMap((entry) => {
      const item = readRecord(entry)
      const id = readString(item?.id, MAX_ID)
      if (id === null) return []
      const start = readRecord(item?.start)
      const end = readRecord(item?.end)
      return [
        {
          id,
          summary: readString(item?.summary, 500),
          status: readString(item?.status, 50),
          start: readString(start?.dateTime, 64) ?? readString(start?.date, 10),
          end: readString(end?.dateTime, 64) ?? readString(end?.date, 10),
          location: readString(item?.location, 500),
          attendees: readArray(item?.attendees, 100).length,
        },
      ]
    })
  }

  async createEvent(
    accessToken: string,
    calendarId: string,
    body: EventWriteBody,
    sendUpdates: SendUpdates,
  ): Promise<EventResult> {
    const url = new URL(this.calendarUrl(calendarId, "/events"))
    url.searchParams.set("sendUpdates", sendUpdates)
    return eventResult(
      await this.client.requestJson(url.toString(), accessToken, { method: "POST", body }),
    )
  }

  /** Partial update: only the keys present in `body` are sent. */
  async patchEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    body: EventWriteBody,
    sendUpdates: SendUpdates,
  ): Promise<EventResult> {
    const url = new URL(
      this.calendarUrl(calendarId, `/events/${encodeURIComponent(eventId)}`),
    )
    url.searchParams.set("sendUpdates", sendUpdates)
    return eventResult(
      await this.client.requestJson(url.toString(), accessToken, { method: "PATCH", body }),
    )
  }

  async deleteEvent(
    accessToken: string,
    calendarId: string,
    eventId: string,
    sendUpdates: SendUpdates,
  ): Promise<void> {
    const url = new URL(
      this.calendarUrl(calendarId, `/events/${encodeURIComponent(eventId)}`),
    )
    url.searchParams.set("sendUpdates", sendUpdates)
    await this.client.requestJson(url.toString(), accessToken, { method: "DELETE" })
  }
}
