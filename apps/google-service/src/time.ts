/**
 * Calendar time handling (#106, slice B).
 *
 * Three accepted input shapes, decided by the string alone:
 * - all-day: `YYYY-MM-DD`;
 * - offset date-time: `YYYY-MM-DDTHH:mm[:ss]Z|±HH:MM`
 *   (an explicit offset is always honoured as-is);
 * - naive date-time: `YYYY-MM-DDTHH:mm[:ss]` without an offset, interpreted in
 *   the operator's time zone (`GOOGLE_DEFAULT_TIMEZONE`, default
 *   `Europe/Vienna`) and returned as an offset date-time.
 *
 * The zone math uses `Intl.DateTimeFormat` (no dependency). It is DST-correct:
 * summer/winter offsets differ, an ambiguous fall-back wall time resolves to
 * its first occurrence, and a wall time skipped by the spring-forward gap is
 * refused instead of silently shifted. Invalid dates (Feb 30), out-of-range
 * fields and impossible offsets return `null`; the caller turns that into one
 * fixed `invalid_request` message naming the field, never the value.
 */

export const DEFAULT_TIME_ZONE = "Europe/Vienna"

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/
const DAY_MS = 86_400_000
const MAX_OFFSET_MINUTES = 14 * 60

export interface DateOnlyTime {
  kind: "date"
  date: string
}

export interface DateTimeTime {
  kind: "dateTime"
  /** RFC 3339 with seconds and an offset (`Z` for UTC). */
  dateTime: string
  /** IANA zone used for display and for recurring expansion. */
  timeZone: string
}

export type EventTime = DateOnlyTime | DateTimeTime

interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function wallParts(instant: number, zone: string): WallClock {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
  const values: Record<string, string> = {}
  for (const part of formatter.formatToParts(new Date(instant))) values[part.type] = part.value
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    // Some engines render midnight as hour 24.
    hour: Number(values.hour) % 24,
    minute: Number(values.minute),
    second: Number(values.second),
  }
}

/** Offset of `zone` at `instant`, in ms (east positive). */
function zoneOffsetMs(instant: number, zone: string): number {
  const whole = Math.floor(instant / 1000) * 1000
  const wall = wallParts(whole, zone)
  return Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second) - whole
}

function pad(value: number): string {
  return String(value).padStart(2, "0")
}

function formatOffset(offsetMs: number): string {
  if (offsetMs === 0) return "Z"
  const sign = offsetMs < 0 ? "-" : "+"
  const total = Math.abs(Math.round(offsetMs / 60_000))
  return `${sign}${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

function formatWall(wall: WallClock, offsetMs: number): string {
  return (
    `${wall.year}-${pad(wall.month)}-${pad(wall.day)}` +
    `T${pad(wall.hour)}:${pad(wall.minute)}:${pad(wall.second)}${formatOffset(offsetMs)}`
  )
}

/**
 * Resolves a wall-clock time in `zone` to an instant. Probes the offsets one
 * day around the naive instant, keeps only round-tripping candidates, and
 * returns the earliest: `null` for a skipped (spring-forward) time, the first
 * occurrence for a repeated (fall-back) one.
 */
export function zonedInstant(
  wall: WallClock,
  zone: string,
): { instant: number; offsetMs: number } | null {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second)
  const offsets = new Set<number>()
  for (const probe of [asUtc - DAY_MS, asUtc, asUtc + DAY_MS]) {
    offsets.add(zoneOffsetMs(probe, zone))
  }
  const candidates: Array<{ instant: number; offsetMs: number }> = []
  for (const offsetMs of offsets) {
    const instant = asUtc - offsetMs
    if (zoneOffsetMs(instant, zone) !== offsetMs) continue
    const seen = wallParts(instant, zone)
    if (
      seen.year !== wall.year ||
      seen.month !== wall.month ||
      seen.day !== wall.day ||
      seen.hour !== wall.hour ||
      seen.minute !== wall.minute ||
      seen.second !== wall.second
    ) {
      continue
    }
    candidates.push({ instant, offsetMs })
  }
  if (candidates.length === 0) return null
  candidates.sort((a, b) => a.instant - b.instant)
  return candidates[0] ?? null
}

function parseOffset(raw: string): number | null {
  if (raw === "Z") return 0
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(raw)
  if (!match) return null
  const hours = Number(match[2])
  const minutes = Number(match[3])
  const total = hours * 60 + minutes
  if (minutes > 59 || total > MAX_OFFSET_MINUTES) return null
  return (match[1] === "-" ? -1 : 1) * total * 60_000
}

/** One calendar input string; `null` when it is not a valid date/date-time. */
export function parseEventTime(value: string, zone: string = DEFAULT_TIME_ZONE): EventTime | null {
  if (value !== value.trim() || value.length === 0) return null
  const date = DATE_PATTERN.exec(value)
  if (date) {
    const year = Number(date[1])
    const month = Number(date[2])
    const day = Number(date[3])
    return isValidDate(year, month, day) ? { kind: "date", date: value } : null
  }
  const match = DATETIME_PATTERN.exec(value)
  if (!match) return null
  const [, rawYear, rawMonth, rawDay, rawHour, rawMinute, rawSecond = "00", offset] = match
  const year = Number(rawYear)
  const month = Number(rawMonth)
  const day = Number(rawDay)
  const hour = Number(rawHour)
  const minute = Number(rawMinute)
  const second = Number(rawSecond)
  if (!isValidDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null

  if (offset === undefined) {
    const resolved = zonedInstant({ year, month, day, hour, minute, second }, zone)
    if (resolved === null) return null
    return {
      kind: "dateTime",
      dateTime: formatWall(wallParts(resolved.instant, zone), resolved.offsetMs),
      timeZone: zone,
    }
  }
  const offsetMs = parseOffset(offset)
  if (offsetMs === null) return null
  const dateTime = `${rawYear}-${rawMonth}-${rawDay}T${rawHour}:${rawMinute}:${rawSecond}${offset}`
  if (Number.isNaN(Date.parse(dateTime))) return null
  return { kind: "dateTime", dateTime, timeZone: zone }
}

/** Absolute key for ordering: epoch ms for date-times, UTC midnight for dates. */
export function eventTimeKey(time: EventTime): number {
  if (time.kind === "dateTime") return Date.parse(time.dateTime)
  const [year, month, day] = time.date.split("-").map(Number)
  return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1)
}

export function sameTimeKind(a: EventTime, b: EventTime): boolean {
  return a.kind === b.kind
}

function formatDateKey(key: number): string {
  const date = new Date(key)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

/** One hour after a date-time, or the next day after an all-day date. */
export function defaultEventEnd(start: EventTime): EventTime {
  if (start.kind === "date") {
    return { kind: "date", date: formatDateKey(eventTimeKey(start) + DAY_MS) }
  }
  const instant = Date.parse(start.dateTime) + 3_600_000
  const offsetMs = zoneOffsetMs(instant, start.timeZone)
  return {
    kind: "dateTime",
    dateTime: formatWall(wallParts(instant, start.timeZone), offsetMs),
    timeZone: start.timeZone,
  }
}

/** A list bound (RFC 3339 with an explicit offset); date-only is not accepted. */
export function parseBoundInstant(value: string): { dateTime: string; instant: number } | null {
  // Offset required: a naive value would silently mean the default zone here.
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null
  const time = parseEventTime(value)
  if (time === null || time.kind !== "dateTime") return null
  return { dateTime: time.dateTime, instant: Date.parse(time.dateTime) }
}

export const MAX_LIST_SPAN_MS = 366 * DAY_MS
