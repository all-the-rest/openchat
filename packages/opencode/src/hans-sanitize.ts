export type Sanitize = (text: string) => string

export const identitySanitize: Sanitize = (text) => text

const REDACTED = "[redacted]"
const MAX_DEPTH = 4
const MAX_ITEMS = 100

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

/**
 * Builds the Hans sanitizer. Raw secrets and their JSON-escaped forms are
 * replaced before control characters and whitespace are collapsed, then the
 * whitespace-collapsed variants are replaced too, so an echoed Basic header,
 * base64 token, double-spaced password or serialized tool argument all become
 * `[redacted]`.
 */
export function createSanitizer(secrets: readonly string[]): Sanitize {
  const expanded = [...secrets]
  for (const secret of secrets) {
    const escaped = jsonEscaped(secret)
    if (escaped !== undefined) expanded.push(escaped)
  }
  const raw = cleanOrdered(expanded)
  const collapsed = cleanOrdered(
    raw.map((secret) => secret.replace(/\s+/g, " ").trim()),
  )
  return (value) => {
    let clean = replaceAll(value, raw)
    clean = clean
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
    return replaceAll(clean, collapsed)
  }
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
