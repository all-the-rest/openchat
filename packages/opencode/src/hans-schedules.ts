import type { Schedule, ScheduleStatus } from "@openchat/contracts"
import { identitySanitize, type Sanitize } from "./hans-sanitize"

type UnknownRecord = Record<string, unknown>

function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

function idText(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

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
