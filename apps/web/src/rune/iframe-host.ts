/**
 * Non-React DOM slot for sandboxed artifact documents.
 *
 * Rune cannot embed iframes; this host is the sole DOM slot and re-checks the
 * exact artifact origin immediately before assigning `src`.
 */

function hasUnsafeCharacters(value: string): boolean {
  return /[\s\x00-\x1f\x7f\\]/u.test(value)
}

function parseOrigin(value: string, originOnly: boolean): string | null {
  if (!value || hasUnsafeCharacters(value)) return null

  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  if (!parsed.hostname || parsed.username || parsed.password) return null

  const schemeEnd = value.indexOf("://")
  if (schemeEnd < 0) return null
  const scheme = value.slice(0, schemeEnd).toLowerCase()
  const authorityStart = schemeEnd + 3
  const suffixStart = value.slice(authorityStart).search(/[/?#]/u)
  const authorityEnd = suffixStart < 0 ? value.length : authorityStart + suffixStart
  const authority = value.slice(authorityStart, authorityEnd)
  if (!authority || authority.includes("@")) return null
  if (originOnly && authorityEnd !== value.length) return null

  let host: string
  let rawPort: string | null = null
  if (authority.startsWith("[")) {
    const closing = authority.indexOf("]")
    if (closing < 0) return null
    const suffix = authority.slice(closing + 1)
    if (suffix) {
      if (!suffix.startsWith(":")) return null
      rawPort = suffix.slice(1)
    }
    host = parsed.hostname.toLowerCase()
  } else {
    if ((authority.match(/:/gu) ?? []).length > 1) return null
    const separator = authority.indexOf(":")
    const rawHost = separator < 0 ? authority : authority.slice(0, separator)
    if (separator >= 0) rawPort = authority.slice(separator + 1)
    if (
      !rawHost ||
      !/^[A-Za-z0-9.-]+$/u.test(rawHost) ||
      rawHost.startsWith(".") ||
      rawHost.endsWith(".") ||
      rawHost.includes("..") ||
      rawHost.split(".").some((label) => !label || label.startsWith("-") || label.endsWith("-"))
    ) {
      return null
    }
    host = rawHost.toLowerCase()
  }

  let port: number | null = null
  if (rawPort !== null) {
    if (!/^\d+$/u.test(rawPort)) return null
    port = Number(rawPort)
    if (!Number.isInteger(port) || port > 65535) return null
  }
  if ((scheme === "http" && port === 80) || (scheme === "https" && port === 443)) {
    port = null
  }
  return `${scheme}://${host}${port === null ? "" : `:${port}`}`
}

/** Fail-closed exact HTTP(S) origin pin with browser URL canonicalization. */
export function isTrustedArtifactUrl(url: string, allowedOrigin: string): boolean {
  const candidate = parseOrigin(url, false)
  const allowed = parseOrigin(allowedOrigin, true)
  return candidate !== null && allowed !== null && candidate === allowed
}

/**
 * Replaces the slot contents with a sandboxed iframe for a trusted artifact.
 *
 * @throws TypeError when the URL is not pinned to `allowedOrigin`.
 */
export function mountIframeSlot(
  slot: HTMLElement,
  url: string,
  allowedOrigin: string,
): HTMLIFrameElement {
  if (!isTrustedArtifactUrl(url, allowedOrigin)) {
    throw new TypeError("Untrusted artifact URL")
  }

  slot.replaceChildren()
  const frame = slot.ownerDocument.createElement("iframe")
  frame.src = url
  // Match ArtifactFrame's sandbox="allow-scripts" at
  // apps/web/src/artifacts/parts.tsx:176-182; never add allow-same-origin.
  frame.setAttribute("sandbox", "allow-scripts")
  frame.referrerPolicy = "no-referrer"
  slot.append(frame)
  return frame
}
