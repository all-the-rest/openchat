/**
 * Leaf record helpers shared by every Hans normalizer module. This module
 * imports nothing: the `unknown` payload walkers below are the one place the
 * `Record<string, unknown>` narrowing and scalar coercions live, so the
 * normalizers (sessions, schedules, models, jobs, …) cannot drift apart.
 */

export type UnknownRecord = Record<string, unknown>

export function asRecord(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : undefined
}

/** Hans ids are strings for sessions and int64 numbers for messages. */
export function idText(value: unknown): string | undefined {
  if (typeof value === "string") return value.length > 0 ? value : undefined
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

export function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

/** Contract ids stay bounded; malformed overlong ids are skipped fail-closed. */
export function boundedId(value: string): string | undefined {
  if (value.length === 0 || value.length > 200) return undefined
  return value
}
