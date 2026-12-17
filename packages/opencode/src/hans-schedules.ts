import type { AutomationRun, Schedule, ScheduleStatus } from "@openchat/contracts"
import { BackendError } from "./errors"
import { callHansAutomation, type HansClient } from "./hans-client"
import type { CreateScheduleInput } from "./index"
import { requirePathID } from "./hans-policy"
import { buildHansTrigger, scheduleTriggerFields } from "./hans-schedule-trigger"
import {
  asRecord,
  finiteNumber,
  idText,
  stringValue,
  type UnknownRecord,
} from "./hans-records"
import { identitySanitize, type Sanitize } from "./hans-sanitize"

const MAX_TITLE = 120
const MAX_ERROR = 300

function cleanText(value: unknown, max: number, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  if (clean.length === 0) return undefined
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

/** Hans caps automation names at 200 UTF-8 bytes; stay within ~80 chars. */
export function automationName(prompt: string): string {
  const trimmed = prompt.trim()
  if (!trimmed) return "Schedule"
  const encoder = new TextEncoder()
  const chars = Array.from(trimmed)
  if (chars.length <= 80 && encoder.encode(trimmed).length <= 200) return trimmed
  let name = ""
  let bytes = 0
  for (const char of chars) {
    const size = encoder.encode(char).length
    if (Array.from(name).length >= 79 || bytes + size > 197) break
    name += char
    bytes += size
  }
  return `${name}…`
}

const SCHEDULE_STATUSES: readonly ScheduleStatus[] = ["active", "done", "paused"]

function scheduleStatus(value: unknown): ScheduleStatus {
  return typeof value === "string" &&
    (SCHEDULE_STATUSES as readonly string[]).includes(value)
    ? (value as ScheduleStatus)
    : "active"
}

function nestedString(record: UnknownRecord, ...path: string[]): string | undefined {
  let current: unknown = record
  for (const key of path) {
    const next = asRecord(current)
    if (!next) return undefined
    current = next[key]
  }
  return stringValue(current)
}

/** Every session reference a Hans automation carries (producing or target). */
export function automationSessionLinks(raw: unknown): string[] {
  const record = asRecord(raw)
  if (!record) return []
  const links: string[] = []
  const sessionId = stringValue(record.sessionId) ?? stringValue(record.session_id)
  if (sessionId && sessionId.length > 0) links.push(sessionId)
  const action = asRecord(record.action)
  const target = action ? nestedString(action, "to", "session") : undefined
  if (target && target.length > 0 && !links.includes(target)) links.push(target)
  return links
}

export function isPromptAutomation(raw: unknown): boolean {
  const record = asRecord(raw)
  const action = record ? asRecord(record.action) : undefined
  return stringValue(action?.type) === "prompt"
}

/**
 * Maps one Hans automation row onto the `Schedule` contract. Camel-case is
 * Hans' wire format (`serde rename_all = "camelCase"`); snake-case fallbacks
 * keep tolerant normalizers honest. Timestamps are epoch milliseconds.
 */
export function normalizeAutomation(
  raw: unknown,
  fallbackSessionID = "",
  sanitize: Sanitize = identitySanitize,
): Schedule | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawId = idText(record.id)
  if (!rawId) return null
  const id = sanitize(rawId)
  if (!id) return null
  const action = asRecord(record.action) ?? {}
  const actionPrompt = sanitize(stringValue(action.prompt) ?? "")
  const links = automationSessionLinks(record)
  const sessionID = sanitize(links[0] ?? fallbackSessionID)
  const name = cleanText(record.name, MAX_TITLE, sanitize)
  const excerpt =
    actionPrompt.length > 80 ? `${actionPrompt.slice(0, 80)}…` : actionPrompt
  const outcome =
    cleanText(record.lastOutcome, 40, sanitize) ??
    cleanText(record.last_outcome, 40, sanitize)
  const rawOutput =
    stringValue(record.lastOutput) ?? stringValue(record.last_output)
  const lastOutput = rawOutput !== undefined ? sanitize(rawOutput) : undefined

  const schedule: Schedule = {
    id,
    sessionID,
    title: name ?? excerpt,
    prompt: actionPrompt,
    status: scheduleStatus(record.status),
    runCount: finiteNumber(record.runCount) ?? finiteNumber(record.run_count) ?? 0,
    created: finiteNumber(record.createdAt) ?? finiteNumber(record.created_at) ?? 0,
    updated: finiteNumber(record.updatedAt) ?? finiteNumber(record.updated_at) ?? 0,
  }
  // Trigger/tz ride the row verbatim (sanitized, bounded): the contract
  // surfaces how the schedule fires without inventing a recurrence model.
  Object.assign(schedule, scheduleTriggerFields(record, sanitize))
  const nextRunAt = finiteNumber(record.nextDueAt) ?? finiteNumber(record.next_due_at)
  if (nextRunAt !== undefined) schedule.nextRunAt = nextRunAt
  const endsAt = finiteNumber(record.expiresAt) ?? finiteNumber(record.expires_at)
  if (endsAt !== undefined) schedule.endsAt = endsAt
  const lastRunAt = finiteNumber(record.lastRunAt) ?? finiteNumber(record.last_run_at)
  if (lastRunAt !== undefined) schedule.lastRunAt = lastRunAt
  if (outcome !== undefined) schedule.lastOutcome = outcome
  if (outcome === "error" || outcome === "failed") {
    const error = cleanText(lastOutput, MAX_ERROR, sanitize)
    if (error !== undefined) schedule.lastError = error
  }
  return schedule
}

/**
 * Run previews arrive already capped (32 KiB) and owner-decrypted on the Hans
 * side; the adapter still bounds what crosses the BFF so one history page
 * stays small: at most 2000 UTF-16 code units in total, ellipsis included.
 * Whitespace is collapsed by the sanitizer (the same treatment schedule
 * error text gets), so a preview is a diagnostic excerpt, not verbatim
 * run output.
 */
const MAX_RUN_PREVIEW = 2000
const MAX_RUN_ID = 200
const DEFAULT_RUN_LIMIT = 20
const MAX_RUN_LIMIT = 100

/** Hans' `?limit=` contract: default 20, values above 100 clamp (never sent). */
export function clampAutomationRunLimit(limit?: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_RUN_LIMIT
  return Math.min(MAX_RUN_LIMIT, Math.max(1, Math.floor(limit)))
}

function runPreview(value: unknown, sanitize: Sanitize): string | null {
  if (typeof value !== "string") return null
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  if (clean.length === 0) return null
  return clean.length > MAX_RUN_PREVIEW
    ? `${clean.slice(0, MAX_RUN_PREVIEW - 1)}…`
    : clean
}

/**
 * Maps one Hans run row (`GET /api/automations/:id/runs`) onto the contract.
 * Every host string is sanitized and bounded; an absent preview stays `null`.
 * Rows without a usable id or automationId are skipped (returns `null`),
 * like the schedule normalizer's required ids.
 */
export function normalizeAutomationRun(
  raw: unknown,
  sanitize: Sanitize = identitySanitize,
): AutomationRun | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawId = idText(record.id)
  if (!rawId) return null
  const id = sanitize(rawId)
  if (!id || id.length > MAX_RUN_ID) return null
  const automationId = sanitize(
    stringValue(record.automationId) ?? stringValue(record.automation_id) ?? "",
  )
  if (!automationId || automationId.length > MAX_RUN_ID) return null
  const startedAt = finiteNumber(record.startedAt) ?? finiteNumber(record.started_at) ?? 0
  const finishedAt =
    finiteNumber(record.finishedAt) ?? finiteNumber(record.finished_at) ?? startedAt
  // The host wire field is `messageId`; the contract field is `messageID`.
  const rawMessageID =
    idText(record.messageId) ?? idText(record.messageID) ?? idText(record.message_id)
  const messageID = rawMessageID ? sanitize(rawMessageID) : ""
  return {
    id,
    automationId,
    run: finiteNumber(record.run) ?? finiteNumber(record.runIndex) ?? 0,
    trigger: cleanText(record.trigger, 40, sanitize) ?? "",
    action: cleanText(record.action, 40, sanitize) ?? "",
    startedAt,
    finishedAt,
    durationMs:
      finiteNumber(record.durationMs) ??
      finiteNumber(record.duration_ms) ??
      Math.max(0, finishedAt - startedAt),
    outcome: cleanText(record.outcome, 40, sanitize) ?? "",
    output: runPreview(record.output, sanitize),
    error: runPreview(record.error, sanitize),
    messageID: messageID.length > 0 && messageID.length <= MAX_RUN_ID ? messageID : null,
  }
}

/**
 * Maps a Hans runs payload; non-array payloads and bad rows yield nothing.
 * Rows are sliced at the entry to the clamped limit (100 without an explicit
 * limit) so an upstream payload cannot outgrow the page the route asked for.
 */
export function normalizeAutomationRuns(
  raw: unknown,
  sanitize: Sanitize = identitySanitize,
  limit?: number,
): AutomationRun[] {
  if (!Array.isArray(raw)) return []
  const cap = limit === undefined ? MAX_RUN_LIMIT : clampAutomationRunLimit(limit)
  const runs: AutomationRun[] = []
  for (const item of raw.slice(0, cap)) {
    const run = normalizeAutomationRun(item, sanitize)
    if (run) runs.push(run)
  }
  return runs
}

function requiredSchedule(
  raw: unknown,
  sanitize: Sanitize,
  fallbackSessionID = "",
): Schedule {
  const schedule = normalizeAutomation(raw, fallbackSessionID, sanitize)
  if (!schedule) {
    throw new BackendError("unavailable", "Hans backend returned an invalid schedule")
  }
  return schedule
}

/**
 * Automation transport (schedules and runs share the disabled-403 mapping
 * via `callHansAutomation`). `fetchAutomations` is the facade's single-flight
 * list read, injected so concurrent list calls still share one request.
 */
export async function listHansSchedules(
  client: HansClient,
  sessionID: string,
  fetchAutomations: () => Promise<unknown>,
): Promise<Schedule[]> {
  const body = await callHansAutomation(() => fetchAutomations())
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) return []
  const schedules: Schedule[] = []
  for (const item of data) {
    const row = asRecord(item)
    if (
      !row ||
      !automationSessionLinks(row).includes(sessionID) ||
      !isPromptAutomation(item)
    ) {
      continue
    }
    const schedule = normalizeAutomation(item, sessionID, client.sanitize)
    if (schedule) {
      schedule.sessionID = client.sanitize(sessionID)
      schedules.push(schedule)
    }
  }
  return schedules
}

export async function createHansSchedule(
  client: HansClient,
  input: CreateScheduleInput,
  now: () => number,
): Promise<Schedule> {
  const trigger = buildHansTrigger(input, now)
  const body: Record<string, unknown> = {
    name: automationName(input.prompt),
    sessionId: input.sessionID,
    trigger,
    action: { type: "prompt", prompt: input.prompt },
  }
  // Hans stores `tz` (UTC, fixed offset or a DST-aware IANA name — resolved
  // host-side via `chrono-tz`) and `expires` for recurring schedules; forward
  // verbatim. Existence of an IANA zone is the host's backstop, not ours.
  if (input.timezone !== undefined) body.tz = input.timezone
  if (input.endDate !== undefined) {
    const expiresMs = Date.parse(input.endDate)
    if (!Number.isFinite(expiresMs)) {
      throw new BackendError("invalid", "A schedule end date must be a valid date and time")
    }
    body.expires = new Date(expiresMs).toISOString()
  }
  const raw = await callHansAutomation(() =>
    client.requestJson<unknown>("POST", "/api/automations", body),
  )
  return requiredSchedule(raw, client.sanitize, input.sessionID)
}

export async function pauseHansSchedule(
  client: HansClient,
  id: string,
): Promise<Schedule> {
  const raw = await callHansAutomation(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/automations/${encodeURIComponent(id)}/pause`,
    ),
  )
  return requiredSchedule(raw, client.sanitize)
}

export async function resumeHansSchedule(
  client: HansClient,
  id: string,
): Promise<Schedule> {
  const raw = await callHansAutomation(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/automations/${encodeURIComponent(id)}/resume`,
    ),
  )
  return requiredSchedule(raw, client.sanitize)
}

export async function deleteHansSchedule(
  client: HansClient,
  id: string,
): Promise<void> {
  await callHansAutomation(() =>
    client.requestJson<unknown>(
      "DELETE",
      `/api/automations/${encodeURIComponent(id)}`,
    ),
  )
}

/**
 * Automation run history. The 403-disabled mapping is the shared
 * `callHansAutomation`; unknown automations stay the client's mapped
 * `not_found`.
 */
export async function listHansAutomationRuns(
  client: HansClient,
  scheduleID: string,
  limit?: number,
): Promise<AutomationRun[]> {
  // Dot-segment/empty ids are rejected before interpolation: `".."` would
  // collapse the path onto `/api/automations/runs` instead of one schedule.
  const schedulePath = requirePathID(scheduleID, "A schedule id is required")
  const clamped = clampAutomationRunLimit(limit)
  const body = await callHansAutomation(() =>
    client.requestJson<unknown>(
      "GET",
      `/api/automations/${encodeURIComponent(schedulePath)}/runs?limit=${clamped}`,
    ),
  )
  return normalizeAutomationRuns(asRecord(body)?.data, client.sanitize, clamped)
}
