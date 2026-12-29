/**
 * Non-React DOM slot for sandboxed artifact documents.
 *
 * Rune cannot embed iframes; this host is the sole DOM slot and re-checks the
 * signed artifact URL immediately before assigning `src`.
 */

function hasUnsafeCharacters(value: string): boolean {
  return /[\s\x00-\x1f\x7f-\x9f\\]/u.test(value)
}

function isCanonicalIpv4(host: string): boolean {
  const octets = host.split(".")
  return (
    octets.length === 4 &&
    octets.every(
      (octet) =>
        /^(0|[1-9]\d*)$/u.test(octet) &&
        Number.isInteger(Number(octet)) &&
        Number(octet) <= 255,
    )
  )
}

function isNumericIpv4Component(label: string): boolean {
  return /^\d+$/u.test(label) || /^0x[0-9a-f]*$/iu.test(label)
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
    const labels = rawHost.split(".")
    if (isNumericIpv4Component(labels[labels.length - 1] ?? "") && !isCanonicalIpv4(rawHost)) {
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

/**
 * Fail-closed signed artifact URL check plus an exact HTTP(S) origin pin.
 * Numeric hosts follow the Rust mirror: only canonical four-octet IPv4 is
 * accepted, never a numeric or `0x`-hex final label or abbreviated address.
 */
const SIGNED_PATH = /\/a\/(?:o\/[0-9a-f]{32}\/)?([0-9a-f]{64})\/*$/u
const EXPIRY = /^[0-9]{1,15}$/u
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/u

function isArtifactId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value)
}

function signedArtifactParts(value: string): { path: string; query: string } | null {
  const schemeEnd = value.indexOf("://")
  if (schemeEnd < 0) return null
  const authorityStart = schemeEnd + 3
  const suffixStart = value.slice(authorityStart).search(/[/?#]/u)
  if (suffixStart < 0) return null
  const suffix = value.slice(authorityStart + suffixStart)
  if (!suffix.startsWith("/")) return null

  const queryStart = suffix.indexOf("?")
  const fragmentStart = suffix.indexOf("#")
  const pathEnd = [queryStart, fragmentStart]
    .filter((index) => index >= 0)
    .reduce((end, index) => Math.min(end, index), suffix.length)
  const path = suffix.slice(0, pathEnd)
  const query =
    queryStart >= 0 && (fragmentStart < 0 || queryStart < fragmentStart)
      ? suffix.slice(queryStart + 1, fragmentStart < 0 ? suffix.length : fragmentStart)
      : ""
  return { path, query }
}

function hasValidSignedQuery(query: string): boolean {
  let expiry: string | undefined
  let signature: string | undefined
  for (const parameter of query.split("&")) {
    const separator = parameter.indexOf("=")
    const key = separator < 0 ? parameter : parameter.slice(0, separator)
    const value = separator < 0 ? "" : parameter.slice(separator + 1)
    if (key === "exp") {
      if (expiry !== undefined) return false
      expiry = value
    } else if (key === "sig") {
      if (signature !== undefined) return false
      signature = value
    }
  }
  return (
    expiry !== undefined &&
    EXPIRY.test(expiry) &&
    signature !== undefined &&
    SIGNATURE.test(signature)
  )
}

export function isTrustedArtifactUrl(
  url: string,
  artifactId: string,
  allowedOrigin: string,
): boolean {
  if (typeof url !== "string" || !isArtifactId(artifactId)) return false
  const candidate = parseOrigin(url, false)
  const allowed = parseOrigin(allowedOrigin, true)
  if (candidate === null || allowed === null || candidate !== allowed) return false

  const parts = signedArtifactParts(url)
  if (parts === null || !hasValidSignedQuery(parts.query)) return false
  const match = SIGNED_PATH.exec(parts.path)
  return match !== null && match[1] === artifactId
}

export interface IframeSlotOptions {
  /** Localized visible title supplied by the caller; never a secret or opaque ID. */
  title: string
  /** Stable non-secret selector, when a test needs one. */
  testId?: string
}

/**
 * Clears the slot, then replaces it with a sandboxed iframe for a trusted artifact.
 *
 * @throws TypeError when the signed URL does not match `artifactId` and `allowedOrigin`.
 * Callers must supply a localized, non-empty title in `options`.
 */
export function mountIframeSlot(
  slot: HTMLElement,
  url: string,
  artifactId: string,
  allowedOrigin: string,
  options: IframeSlotOptions,
): HTMLIFrameElement {
  slot.replaceChildren()
  if (!isTrustedArtifactUrl(url, artifactId, allowedOrigin)) {
    throw new TypeError("Untrusted artifact URL")
  }
  if (typeof options.title !== "string" || !options.title.trim()) {
    throw new TypeError("Iframe title is required")
  }

  const frame = slot.ownerDocument.createElement("iframe")
  frame.src = url
  frame.title = options.title
  // Match ArtifactFrame's sandbox="allow-scripts" at
  // apps/web/src/artifacts/parts.tsx:176-182; never add allow-same-origin.
  frame.setAttribute("sandbox", "allow-scripts")
  frame.referrerPolicy = "no-referrer"
  frame.loading = "lazy"
  if (options.testId) frame.setAttribute("data-testid", options.testId)
  slot.append(frame)
  return frame
}
