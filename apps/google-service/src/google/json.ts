/**
 * Bounded readers for Google JSON responses (#106, slice B). Upstream bodies
 * are untrusted: every field is type-checked, length-capped and defaulted, and
 * an unknown shape degrades to an empty value instead of echoing anything.
 */

export function readRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function readString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null
  const clean = value.trim()
  return clean.length === 0 ? null : clean.slice(0, maxLength)
}

export function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

export function readArray(value: unknown, maxItems: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, maxItems) : []
}

/** Header values are display text: collapse controls so a value stays one line. */
export function readHeader(value: unknown, maxLength = 2000): string | null {
  const text = readString(value, maxLength)
  return text === null ? null : text.replace(/[\u0000-\u001f\u007f]+/g, " ")
}
