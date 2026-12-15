export type Sanitize = (text: string) => string

export const identitySanitize: Sanitize = (text) => text

/** Callable sanitizer with the streaming-safe helpers exposed to delta code. */
export interface HansSanitizer extends Sanitize {
  sanitizeStream: Sanitize
  maxSecretLength: number
  /** Splits a raw stream buffer into resolved output and an unresolved suffix. */
  splitStream(raw: string): { emit: string; rest: string }
}

const REDACTED = "[redacted]"
const MAX_DEPTH = 4
const MAX_ITEMS = 100
const CONTROL_STREAM = /[\u0000-\u0008\u000b-\u001f\u007f]+/g

function cleanOrdered(secrets: readonly string[]): string[] {
  return [...new Set(secrets.filter((secret) => secret.length > 0))].sort(
    (left, right) => right.length - left.length,
  )
}

function replaceAll(value: string, secrets: readonly string[]): string {
  let clean = value
  for (const secret of secrets) clean = clean.split(secret).join(REDACTED)
  return clean
}

function jsonEscaped(secret: string): string | undefined {
  const quoted = JSON.stringify(secret)
  if (typeof quoted !== "string") return undefined
  const inner = quoted.slice(1, -1)
  return inner !== secret && inner.length > 0 ? inner : undefined
}

function isControlCode(code: number): boolean {
  return (code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f
}

function isSpaceish(char: string): boolean {
  return isControlCode(char.charCodeAt(0)) || /\s/.test(char)
}

/** Strips control characters except `\n`/`\t`, preserving layout whitespace. */
function stripStreamControls(value: string): string {
  return value.replace(CONTROL_STREAM, " ")
}

type CollapsedMatch =
  | { status: "match"; end: number }
  | { status: "partial" }
  | { status: "none" }

/** Matches a collapsed secret where each space matches a raw `\s+` run. */
function matchCollapsed(text: string, start: number, pattern: string): CollapsedMatch {
  let i = start
  let p = 0
  while (p < pattern.length) {
    if (pattern[p] === " ") {
      if (i >= text.length) return { status: "partial" }
      if (!isSpaceish(text[i]!)) return { status: "none" }
      while (i < text.length && isSpaceish(text[i]!)) i += 1
      p += 1
      if (i >= text.length && p < pattern.length) return { status: "partial" }
    } else {
      if (i >= text.length) return { status: "partial" }
      if (text[i] !== pattern[p]) return { status: "none" }
      i += 1
      p += 1
    }
  }
  return { status: "match", end: i }
}

function matchEndAt(
  text: string,
  start: number,
  raw: readonly string[],
  collapsed: readonly string[],
): number | undefined {
  for (const pattern of raw) {
    if (text.startsWith(pattern, start)) return start + pattern.length
  }
  for (const pattern of collapsed) {
    const matched = matchCollapsed(text, start, pattern)
    if (matched.status === "match" && matched.end > start) return matched.end
  }
  return undefined
}

function couldMatchWithFuture(
  text: string,
  start: number,
  raw: readonly string[],
  collapsed: readonly string[],
): boolean {
  const suffix = text.slice(start)
  for (const pattern of raw) {
    if (suffix.length < pattern.length && pattern.startsWith(suffix)) return true
  }
  for (const pattern of collapsed) {
    if (matchCollapsed(text, start, pattern).status === "partial") return true
  }
  return false
}

function sanitizeStreamText(
  text: string,
  raw: readonly string[],
  collapsed: readonly string[],
): string {
  let out = ""
  let plain = ""
  let i = 0
  while (i < text.length) {
    const end = matchEndAt(text, i, raw, collapsed)
    if (end !== undefined) {
      out += stripStreamControls(plain) + REDACTED
      plain = ""
      i = end
      continue
    }
    plain += text[i]
    i += 1
  }
  return out + stripStreamControls(plain)
}

function splitStreamText(
  text: string,
  raw: readonly string[],
  collapsed: readonly string[],
  maxSecretLength: number,
): { emit: string; rest: string } {
  if (text.length === 0) return { emit: "", rest: "" }
  const holdback = Math.max(0, maxSecretLength - 1)
  const maxEnd = text.length > holdback ? text.length - holdback : 0
  let out = ""
  let plain = ""
  let i = 0
  while (i < maxEnd) {
    const end = matchEndAt(text, i, raw, collapsed)
    if (end !== undefined) {
      out += stripStreamControls(plain) + REDACTED
      plain = ""
      i = end
      continue
    }
    if (couldMatchWithFuture(text, i, raw, collapsed)) break
    plain += text[i]
    i += 1
  }
  return { emit: out + stripStreamControls(plain), rest: text.slice(i) }
}

/**
 * Builds the Hans sanitizer. Raw secrets and their JSON-escaped forms are
 * replaced before control characters and whitespace are collapsed, then the
 * whitespace-collapsed variants are replaced too, so an echoed Basic header,
 * base64 token, double-spaced password or serialized tool argument all become
 * `[redacted]`. `sanitizeStream` applies the same secret set without collapsing
 * content whitespace, and `splitStream` holds back enough raw input to catch
 * secrets split across streaming fragments.
 */
export function createSanitizer(secrets: readonly string[]): HansSanitizer {
  const expanded = [...secrets]
  for (const secret of secrets) {
    const escaped = jsonEscaped(secret)
    if (escaped !== undefined) expanded.push(escaped)
  }
  const raw = cleanOrdered(expanded)
  const collapsed = cleanOrdered(
    raw.map((secret) => secret.replace(/\s+/g, " ").trim()),
  )
  const maxSecretLength = raw.reduce(
    (longest, secret) => Math.max(longest, secret.length),
    0,
  )
  const sanitize = ((value: string) => {
    let clean = replaceAll(value, raw)
    clean = clean
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    return replaceAll(clean, collapsed)
  }) as HansSanitizer
  sanitize.sanitizeStream = (value: string) =>
    sanitizeStreamText(value, raw, collapsed)
  sanitize.maxSecretLength = maxSecretLength
  sanitize.splitStream = (rawText: string) =>
    splitStreamText(rawText, raw, collapsed, maxSecretLength)
  return sanitize
}

/** Deep-sanitizes passthrough payloads with bounded depth and item counts. */
export function sanitizeDeep(
  value: unknown,
  sanitize: Sanitize,
  depth = 0,
): unknown {
  if (typeof value === "string") return sanitize(value)
  if (depth >= MAX_DEPTH) {
    return value !== null && typeof value === "object" ? "[truncated]" : value
  }
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ITEMS)
      .map((item) => sanitizeDeep(item, sanitize, depth + 1))
  }
  if (value !== null && typeof value === "object") {
    const clean: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(
      0,
      MAX_ITEMS,
    )) {
      clean[sanitize(key)] = sanitizeDeep(entry, sanitize, depth + 1)
    }
    return clean
  }
  return value
}
