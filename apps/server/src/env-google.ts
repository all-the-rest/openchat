/**
 * Google service client configuration for the BFF (#106). Kept out of
 * `env.ts` (already at the 400-line budget) and read from the environment at
 * route-registration time: the BFF only needs it when a Google service is
 * deployed, and an unset pair keeps today's fake/Hans behaviour.
 */
export interface GoogleServiceEnv {
  /** Service base URL, normalized without a trailing slash. */
  url: string
  /** Shared bearer the BFF presents to `/internal/google/*`. */
  token: string
}

/**
 * Reads `GOOGLE_SERVICE_URL` + `GOOGLE_INTERNAL_TOKEN`.
 *
 * - Both empty → `null`: no Google service in this deployment, the BFF keeps
 *   using the backend's Google port (fake in tests, Hans on the Hans backend).
 * - Exactly one set → boot error. A half-configured pair must not silently
 *   fall back to a host surface the operator did not intend.
 * - Both set → validated: an http(s) base URL without credentials, query or
 *   fragment, and a bearer of at least 32 characters (the same floor as the
 *   other internal tokens).
 *
 * Messages name variables only; values are never echoed.
 */
export function loadGoogleServiceEnv(
  source: Record<string, string | undefined> = process.env,
): GoogleServiceEnv | null {
  const rawUrl = source.GOOGLE_SERVICE_URL?.trim() ?? ""
  const token = source.GOOGLE_INTERNAL_TOKEN?.trim() ?? ""
  if (rawUrl.length === 0 && token.length === 0) return null
  if (rawUrl.length === 0 || token.length === 0) {
    throw new Error("GOOGLE_SERVICE_URL and GOOGLE_INTERNAL_TOKEN must be set together")
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("GOOGLE_SERVICE_URL must be an http(s) URL")
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("GOOGLE_SERVICE_URL must be an http(s) URL")
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("GOOGLE_SERVICE_URL must not carry credentials, a query or a fragment")
  }
  if (token.length < 32) {
    throw new Error("GOOGLE_INTERNAL_TOKEN must be at least 32 characters")
  }
  const path = parsed.pathname.replace(/\/+$/, "")
  return { url: `${parsed.origin}${path}`, token }
}
