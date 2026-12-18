import { invalid } from "./common"

/**
 * Argument readers for the Gmail/Calendar tools (#106, slice B). The JSON
 * schema is the advertised contract; these checks are the enforced one, so a
 * caller that skips the schema still cannot smuggle oversized strings,
 * control characters, header injection or unknown keys into a Google call.
 * Every message is fixed and names a field or a constraint, never a value.
 */

const CONTROL = /[\u0000-\u001f\u007f]/
// Free text (mail body, event description/location) may span lines; other C0
// controls and DEL stay refused.
const TEXT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,63}$/
const ADDRESS = /^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@,;:<>()[\]\\"]+$/
const MAX_ADDRESS = 320

export function argsRecord(args: unknown): Record<string, unknown> {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    invalid("arguments must be an object")
  }
  return args as Record<string, unknown>
}

export function rejectUnknownKeys(
  args: Record<string, unknown>,
  allowed: readonly string[],
): void {
  for (const key of Object.keys(args)) {
    if (allowed.includes(key)) continue
    invalid(`unknown argument ${IDENTIFIER.test(key) ? key : "?"}`)
  }
}

function requireStringShape(
  args: Record<string, unknown>,
  key: string,
  max: number,
  min: number,
): string {
  const value = args[key]
  if (typeof value !== "string" || value.length < min || value.length > max) {
    invalid(
      min === 0
        ? `${key} must be a string of at most ${max} characters`
        : `${key} must be a string of ${min} to ${max} characters`,
    )
  }
  return value
}

export function requireString(
  args: Record<string, unknown>,
  key: string,
  max: number,
  min = 1,
): string {
  const value = requireStringShape(args, key, max, min)
  if (CONTROL.test(value)) invalid(`${key} must not contain control characters`)
  return value
}

export function optionalString(
  args: Record<string, unknown>,
  key: string,
  max: number,
): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > max) {
    invalid(`${key} must be a string of at most ${max} characters`)
  }
  if (CONTROL.test(value)) invalid(`${key} must not contain control characters`)
  return value
}

/** Like requireString, but allows CR/LF/TAB: for multi-line free text. */
export function requireText(
  args: Record<string, unknown>,
  key: string,
  max: number,
  min = 1,
): string {
  const value = requireStringShape(args, key, max, min)
  if (TEXT_CONTROL.test(value)) invalid(`${key} must not contain control characters`)
  return value
}

export function optionalText(
  args: Record<string, unknown>,
  key: string,
  max: number,
): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > max) {
    invalid(`${key} must be a string of at most ${max} characters`)
  }
  if (TEXT_CONTROL.test(value)) invalid(`${key} must not contain control characters`)
  return value
}

export function optionalInteger(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const value = args[key]
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    invalid(`${key} must be an integer from ${min} to ${max}`)
  }
  return value
}

export function optionalEnum<T extends string>(
  args: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = args[key]
  if (value === undefined) return fallback
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    invalid(`${key} must be one of: ${allowed.join(", ")}`)
  }
  return value as T
}

export function optionalStringArray(
  args: Record<string, unknown>,
  key: string,
  maxItems: number,
  maxLength: number,
): string[] | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > maxItems) {
    invalid(`${key} must be an array of at most ${maxItems} strings`)
  }
  return value.map((entry) => {
    if (typeof entry !== "string" || entry.length === 0 || entry.length > maxLength) {
      invalid(`${key} entries must be strings of 1 to ${maxLength} characters`)
    }
    if (CONTROL.test(entry)) invalid(`${key} entries must not contain control characters`)
    return entry
  })
}

function parseAddresses(key: string, raw: string, maxRecipients: number): string[] {
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  if (entries.length === 0 || entries.length > maxRecipients) {
    invalid(`${key} must list 1 to ${maxRecipients} email addresses`)
  }
  for (const entry of entries) {
    if (entry.length > MAX_ADDRESS || !ADDRESS.test(entry)) {
      invalid(`${key} must be a comma-separated list of plain email addresses`)
    }
  }
  return entries
}

/** A To/Cc/Bcc header: comma-separated plain addresses, normalized to ", ". */
export function emailHeader(
  args: Record<string, unknown>,
  key: string,
  required: boolean,
): string | undefined {
  const value = args[key]
  if (value === undefined) {
    if (required) invalid(`${key} is required`)
    return undefined
  }
  if (typeof value !== "string" || value.length === 0 || value.length > 2000) {
    invalid(`${key} must be a string of 1 to 2000 characters`)
  }
  if (CONTROL.test(value)) invalid(`${key} must not contain control characters`)
  return parseAddresses(key, value, 50).join(", ")
}

export function attendeeEmails(
  args: Record<string, unknown>,
  key: string,
): string[] | undefined {
  const values = optionalStringArray(args, key, 100, MAX_ADDRESS)
  if (values === undefined) return undefined
  const emails = values.flatMap((value) => parseAddresses(key, value, 100))
  if (emails.length > 100) invalid(`${key} must list at most 100 email addresses`)
  return emails
}
