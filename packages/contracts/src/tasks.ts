import { z } from "zod"

/**
 * Scheduled work and background jobs.
 *
 * These are the stable fields the UI needs, normalized from the host's
 * `experimental.schedule.*` and `experimental.job.list` responses (or Hans
 * automations/jobs). Host-only fields (conditions, raw output) stay in the
 * adapter; timezone and trigger kind/detail are contract fields (#72).
 */

/** Mirrors the host schedule status union. */
export type ScheduleStatus = "active" | "done" | "paused"

/**
 * How a schedule fires, as normalized from the host trigger (`when` on the
 * live host, `trigger` on Hans). `once` covers the one-shot `in`/`at` forms.
 */
export type ScheduleTriggerKind = "once" | "every" | "cron" | "event"

/**
 * One server-side schedule. It runs on the host even when no browser is open.
 * `title` is the host name or, when absent, a short excerpt of `prompt`.
 */
export interface Schedule {
  id: string
  sessionID: string
  title: string
  prompt: string
  status: ScheduleStatus
  /**
   * Host-reported timezone of the trigger (`UTC`, a fixed `±HH:MM` offset,
   * or a DST-aware IANA name such as `Europe/Vienna` on Hans; the host `tz`
   * string on the live host), when the host reports one. Adapters forward the
   * host string without inventing a zone.
   */
  timezone?: string
  /** How the schedule fires, when the host reports a recognizable trigger. */
  triggerKind?: ScheduleTriggerKind
  /**
   * Bounded host trigger detail for display: the every-duration text, the
   * cron expression, or `<server>:<event>` for an event trigger. Absent for
   * one-shot schedules (their instant already rides `nextRunAt`/`endsAt`).
   */
  triggerDetail?: string
  /** Epoch ms of the next fire, when the host reports one. */
  nextRunAt?: number
  /** Epoch ms at which the schedule stops, when the host reports one. */
  endsAt?: number
  runCount: number
  /** Epoch ms of the last fire, when the host reports one. */
  lastRunAt?: number
  /** Host outcome of the last fire, e.g. `fired` or `failed`. */
  lastOutcome?: string
  /** Bounded host error text of a failed run; diagnostics only. */
  lastError?: string
  created: number
  updated: number
}

/**
 * One recorded run of a schedule. Timestamps are epoch ms. `output` and
 * `error` are bounded previews the host already capped before sealing;
 * adapters may additionally collapse their whitespace, so treat them as
 * diagnostic excerpts rather than verbatim run output. `null` means the
 * host stored no preview for the run. `messageID` is the chat message the
 * run delivered, when it delivered one.
 */
export interface AutomationRun {
  id: string
  automationId: string
  /** Monotonic run index of the schedule, starting at 1. */
  run: number
  /** How the run was triggered, e.g. `at`, `every`, `cron`, `manual`. */
  trigger: string
  /** What the run did, e.g. `prompt`. */
  action: string
  startedAt: number
  finishedAt: number
  durationMs: number
  /** Host outcome of the run, e.g. `ok` or `error`. */
  outcome: string
  output: string | null
  error: string | null
  messageID: string | null
}

export type BackgroundJobKind = "shell" | "subagent" | "image"
export type BackgroundJobStatus = "running" | "completed" | "error" | "cancelled"

/**
 * A long-running shell command, subagent or image job. Jobs are listed flat:
 * there is no parent/child session tree in the pinned host API.
 */
export interface BackgroundJob {
  id: string
  sessionID: string
  /**
   * The task's own conversation for subagent jobs on hosts that report one
   * separately (live `childSessionID`); Hans reports the child session as
   * `sessionID` itself, so this stays absent there.
   */
  childSessionID?: string
  kind: BackgroundJobKind
  status: BackgroundJobStatus
  title?: string
  /** Epoch ms from the host's `time.started`. */
  started: number
  /** Epoch ms from the host's `time.completed`, when the job has finished. */
  finished?: number
}

/** Duration accepted by the v1 "end condition" form, e.g. `15 minutes`. */
const AFTER_PATTERN = /^(\d+)\s+(second|minute|hour|day|week)s?$/i

/** Upper bound of a v1 one-shot delay, expressed per unit. */
const AFTER_CAPS: Record<string, number> = {
  second: 90 * 24 * 60 * 60,
  minute: 90 * 24 * 60,
  hour: 90 * 24,
  day: 90,
  week: 12,
}

const AFTER_MILLIS: Record<string, number> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
}

/** `datetime-local` input (`2026-11-18T09:30`) or an ISO instant with offset. */
const AT_PATTERN = /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/

export const scheduleEndsSchema = z
  .object({
    after: z.string().trim().min(1).max(32).optional(),
    at: z.string().trim().min(1).max(32).optional(),
  })
  .refine((value) => (value.after === undefined) !== (value.at === undefined), {
    message: "Provide exactly one of after or at",
  })
  .refine(
    (value) => {
      if (value.after === undefined) return true
      const match = AFTER_PATTERN.exec(value.after)
      const unit = match?.[2]
      if (!unit) return false
      const amount = Number(match[1])
      const cap = AFTER_CAPS[unit.toLowerCase()]
      return cap !== undefined && amount >= 1 && amount <= cap
    },
    { message: "after must be a duration of at least one unit and at most 90 days" },
  )
  .refine(
    (value) => {
      if (value.at === undefined) return true
      const match = AT_PATTERN.exec(value.at)
      if (!match || !Number.isFinite(Date.parse(value.at))) return false
      const year = Number(match[1])
      return year >= 2000 && year <= 2100
    },
    { message: "at must be a valid date and time between 2000 and 2100" },
  )

/**
 * Cron validation mirroring Hans' parser (`cron.rs::parse`/`parse_field`):
 * five fields (minute hour day-of-month month day-of-week) with Hans' exact
 * bounds (0–59, 0–23, 1–31, 1–12, 0–7), comma lists without empty entries,
 * `lo-hi` ranges with lo ≤ hi, steps ≥ 1, and `*`. Digit-only numbers (Hans
 * rejects signs). No-slot expressions (e.g. Feb 30) still fail host-side —
 * the host remains the backstop for those.
 */
const CRON_BOUNDS: readonly (readonly [number, number])[] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
]

function cronNumberInBounds(text: string, field: number): boolean {
  if (!/^\d+$/.test(text)) return false
  const [min, max] = CRON_BOUNDS[field] as readonly [number, number]
  const value = Number(text)
  return value >= min && value <= max
}

function validCronField(fieldText: string, field: number): boolean {
  for (const item of fieldText.split(",")) {
    if (item.length === 0) return false
    const slash = item.indexOf("/")
    const base = slash === -1 ? item : item.slice(0, slash)
    if (slash !== -1) {
      const step = item.slice(slash + 1)
      if (!/^\d+$/.test(step) || Number(step) < 1) return false
      if (step.includes("/")) return false
    }
    if (base === "*") continue
    const dash = base.indexOf("-")
    if (dash === -1) {
      if (!cronNumberInBounds(base, field)) return false
      continue
    }
    const lo = base.slice(0, dash)
    const hi = base.slice(dash + 1)
    if (hi.includes("-")) return false
    if (!cronNumberInBounds(lo, field) || !cronNumberInBounds(hi, field)) return false
    if (Number(lo) > Number(hi)) return false
  }
  return true
}

/** True when the expression is a Hans-acceptable five-field cron. */
export function validateCronExpression(expression: string): boolean {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return false
  return fields.every((fieldText, index) => validCronField(fieldText, index))
}

/** Hans' default minimum interval for prompt automations (host-configurable backstop). */
export const MIN_EVERY_INTERVAL_MS = 60_000

/**
 * Validates the shape of a schedule timezone: `UTC`/`Z` (case-insensitive),
 * a fixed `±HH:MM` offset, or an IANA name such as `Europe/Vienna`,
 * `America/Argentina/Buenos_Aires` or `Etc/GMT+5`. IANA names are bounded
 * (<= 64 chars) and checked for shape only — whether a zone exists is left
 * to the host, which resolves it with `chrono-tz` (DST-aware).
 */
export function isValidScheduleTimezone(value: string): boolean {
  if (value.length === 0 || value.length > 64) return false
  if (/^(UTC|Z)$/i.test(value)) return true
  const offset = /^([+-])(\d{2}):(\d{2})$/.exec(value)
  if (offset) return Number(offset[2]) <= 23 && Number(offset[3]) <= 59
  // IANA shape: no traversal/whitespace, no leading or trailing slash, at
  // least one segment of `[A-Za-z0-9_+-]` starting with a letter.
  if (value.includes("..") || /\s/.test(value)) return false
  if (value.startsWith("/") || value.endsWith("/")) return false
  if (!/^[A-Za-z]/.test(value)) return false
  return value.split("/").every((segment) => /^[A-Za-z0-9_+-]+$/.test(segment))
}

/** True for a contract duration text (`30 minutes`, 1 unit … 90 days). */
export function isValidScheduleDuration(value: string): boolean {
  const match = AFTER_PATTERN.exec(value)
  const unit = match?.[2]
  if (!unit) return false
  const amount = Number(match[1])
  const cap = AFTER_CAPS[unit.toLowerCase()]
  return cap !== undefined && amount >= 1 && amount <= cap
}

function isValidDuration(value: string): boolean {
  return isValidScheduleDuration(value)
}

/** True for a `datetime-local`/ISO instant text in range (past allowed here; the create schema checks futureness). */
export function isValidScheduleInstant(value: string): boolean {
  const match = AT_PATTERN.exec(value)
  if (!match || !Number.isFinite(Date.parse(value))) return false
  const year = Number(match[1])
  return year >= 2000 && year <= 2100
}

function isValidInstant(value: string): boolean {
  return isValidScheduleInstant(value)
}

/** True when the instant text parses to a moment strictly after `now`. */
export function isFutureInstant(value: string, now: number): boolean {
  return isValidScheduleInstant(value) && Date.parse(value) > now
}

/**
 * One timing per schedule: a one-shot `ends`, a recurring `every` duration,
 * a `cron` expression, or an `event` trigger on one MCP server. `timezone`
 * (`UTC`, a fixed offset or an IANA name) and `endDate` (recurring schedules
 * only) refine the timing; adapters that cannot honor a field reject instead
 * of dropping it.
 */
export const createScheduleRequestSchema = z
  .object({
    prompt: z.string().trim().min(1).max(4000),
    ends: scheduleEndsSchema.optional(),
    every: z.string().trim().min(1).max(32).optional(),
    cron: z.string().trim().min(1).max(64).optional(),
    event: z
      .object({
        server: z.string().trim().min(1).max(128),
        event: z.string().trim().min(1).max(256),
      })
      .optional(),
    timezone: z.string().trim().min(1).max(64).optional(),
    endDate: z.string().trim().min(1).max(32).optional(),
  })
  .refine(
    (value) =>
      [value.ends, value.every, value.cron, value.event].filter((part) => part !== undefined)
        .length === 1,
    { message: "Provide exactly one timing: ends, every, cron or event" },
  )
  .refine(
    (value) =>
      value.every === undefined ||
      (isValidDuration(value.every) &&
        (scheduleDurationMillis(value.every) ?? 0) >= MIN_EVERY_INTERVAL_MS),
    {
      message:
        "every must be a duration of at least one minute and at most 90 days",
    },
  )
  .refine((value) => value.cron === undefined || validateCronExpression(value.cron), {
    message:
      "cron must be five fields (minute hour day-of-month month day-of-week) within field bounds",
  })
  .refine(
    (value) =>
      value.ends?.at === undefined || isFutureInstant(value.ends.at, Date.now()),
    { message: "at must be in the future" },
  )
  .refine(
    (value) =>
      value.endDate === undefined || isFutureInstant(value.endDate, Date.now()),
    { message: "endDate must be in the future" },
  )
  .refine(
    (value) => value.timezone === undefined || isValidScheduleTimezone(value.timezone),
    {
      message:
        'timezone must be "UTC", a fixed offset like "+02:00" or an IANA name like "Europe/Vienna"',
    },
  )
  .refine((value) => value.endDate === undefined || isValidInstant(value.endDate), {
    message: "endDate must be a valid date and time between 2000 and 2100",
  })
  .refine(
    (value) =>
      value.endDate === undefined || value.every !== undefined || value.cron !== undefined,
    { message: "endDate is only valid with every or cron" },
  )

export type ScheduleEnds = z.infer<typeof scheduleEndsSchema>
export type CreateScheduleRequest = z.infer<typeof createScheduleRequestSchema>

/**
 * Epoch ms of a validated one-shot end condition. `after` resolves against
 * `now`; `at` is already an instant (or a wall-clock time parsed locally).
 */
export function scheduleEndsMillis(ends: ScheduleEnds, now: number): number | undefined {
  if (ends.at !== undefined) {
    const parsed = Date.parse(ends.at)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  if (ends.after === undefined) return undefined
  const match = AFTER_PATTERN.exec(ends.after)
  const unit = match?.[2]
  if (!unit) return undefined
  const multiplier = AFTER_MILLIS[unit.toLowerCase()]
  if (multiplier === undefined) return undefined
  return now + Number(match[1]) * multiplier
}

/**
 * Milliseconds of a validated duration text (`30 minutes`), for recurring
 * `every` triggers. `undefined` when the text is not a known duration.
 */
export function scheduleDurationMillis(duration: string): number | undefined {
  const match = AFTER_PATTERN.exec(duration)
  const unit = match?.[2]
  if (!unit) return undefined
  const multiplier = AFTER_MILLIS[unit.toLowerCase()]
  if (multiplier === undefined) return undefined
  return Number(match[1]) * multiplier
}
