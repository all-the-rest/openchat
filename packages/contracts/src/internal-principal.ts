/**
 * Authenticated user principal forwarded by an MCP sidecar to the BFF (#97).
 *
 * The sidecar is the only party that sees Hans' signed `x-hans-*` assertion
 * (`hans/src/mcp.rs` in Hans v0.15.0). It verifies that assertion and then
 * re-signs the user/session for the BFF with the internal bearer token it
 * already shares with the BFF: this module is that second envelope.
 *
 * It is deliberately not part of the root contracts export: it imports
 * `node:crypto`, so only Node-side code (BFF, sidecars) may load it, via
 * `@openchat/contracts/internal-principal`.
 *
 * - The static bearer token stays transport authentication.
 * - The principal is authenticated by an HMAC over the timestamp, the route
 *   scope, the user and the session, so a bare header can never be trusted.
 * - The timestamp bounds replay to `INTERNAL_PRINCIPAL_SKEW_SECONDS`.
 * - The scope pins one assertion to one internal surface, so an artifact
 *   assertion cannot be replayed on the memory route even if tokens leak.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

export const INTERNAL_PRINCIPAL_USER_HEADER = "x-openchat-principal"
export const INTERNAL_PRINCIPAL_SESSION_HEADER = "x-openchat-principal-session"
export const INTERNAL_PRINCIPAL_TS_HEADER = "x-openchat-principal-ts"
export const INTERNAL_PRINCIPAL_ASSERTION_HEADER = "x-openchat-principal-assertion"

/** Accepted clock skew, in seconds, between sidecar and BFF. */
export const INTERNAL_PRINCIPAL_SKEW_SECONDS = 60

/**
 * One scope per internal surface. The sidecar signs it and the BFF checks it,
 * so an assertion minted for one route never opens another.
 */
export const INTERNAL_PRINCIPAL_SCOPES = {
  memory: "memory",
  artifacts: "artifacts",
  documents: "documents",
} as const

/** Longest accepted user or session id; longer values are refused, not cut. */
export const INTERNAL_PRINCIPAL_MAX_CHARS = 200

/** One authenticated end user (and optionally their session). */
export interface InternalPrincipal {
  user: string
  session?: string
}

/** What the assertion signs: the principal plus its time and route scope. */
export interface InternalPrincipalClaim extends InternalPrincipal {
  timestamp: number
  scope: string
}

const VISIBLE = /^[\x21-\x7e]+$/

/** Printable, non-empty and bounded: ids are opaque, never paths or prose. */
export function isPrincipalField(value: string): boolean {
  return value.length > 0 && value.length <= INTERNAL_PRINCIPAL_MAX_CHARS && VISIBLE.test(value)
}

/** The exact signed bytes; every field is length-delimited by a newline. */
export function internalPrincipalPayload(claim: InternalPrincipalClaim): string {
  return [
    "openchat-internal-principal-v1",
    String(claim.timestamp),
    claim.scope,
    claim.user,
    claim.session ?? "",
  ].join("\n")
}

export function signInternalPrincipal(secret: string, claim: InternalPrincipalClaim): string {
  return createHmac("sha256", secret).update(internalPrincipalPayload(claim)).digest("hex")
}

/**
 * The four headers a sidecar adds to its BFF call. Only the user header is
 * always present; the session header is omitted when Hans named no session
 * (for example an automation or an admin call).
 */
export function internalPrincipalHeaders(
  secret: string,
  scope: string,
  principal: InternalPrincipal,
  timestamp: number = Math.floor(Date.now() / 1000),
): Record<string, string> {
  const headers: Record<string, string> = {
    [INTERNAL_PRINCIPAL_USER_HEADER]: principal.user,
    [INTERNAL_PRINCIPAL_TS_HEADER]: String(timestamp),
    [INTERNAL_PRINCIPAL_ASSERTION_HEADER]: signInternalPrincipal(secret, {
      ...principal,
      scope,
      timestamp,
    }),
  }
  if (principal.session !== undefined) headers[INTERNAL_PRINCIPAL_SESSION_HEADER] = principal.session
  return headers
}

export type InternalPrincipalCheck =
  | { ok: true; principal: InternalPrincipal }
  | { ok: false; reason: "missing" | "invalid" | "stale" | "forged" }

export interface CheckInternalPrincipalOptions {
  /** The internal bearer token shared by one sidecar and the BFF. */
  secret: string
  /** The logical surface, e.g. `memory`, `artifacts` or `documents`. */
  scope: string
  /** Reads one request header; absent and empty are the same. */
  header(name: string): string | undefined
  /** Injected clock for tests; seconds since the epoch. */
  nowSeconds?: number
  skewSeconds?: number
}

/**
 * Verifies the sidecar's principal envelope. A missing header set is
 * `missing`; a partial, malformed or out-of-window one is refused; the
 * assertion is compared in constant time after hashing both sides, so a
 * length difference cannot leak through timing.
 */
export function checkInternalPrincipal(
  options: CheckInternalPrincipalOptions,
): InternalPrincipalCheck {
  const user = options.header(INTERNAL_PRINCIPAL_USER_HEADER)?.trim() ?? ""
  const session = options.header(INTERNAL_PRINCIPAL_SESSION_HEADER)?.trim() || undefined
  const rawTimestamp = options.header(INTERNAL_PRINCIPAL_TS_HEADER)?.trim() ?? ""
  const assertion = options.header(INTERNAL_PRINCIPAL_ASSERTION_HEADER)?.trim() ?? ""
  if (user === "" && rawTimestamp === "" && assertion === "") return { ok: false, reason: "missing" }
  if (
    !isPrincipalField(user) ||
    (session !== undefined && !isPrincipalField(session)) ||
    !/^\d{1,12}$/.test(rawTimestamp) ||
    !/^[0-9a-fA-F]{64}$/.test(assertion)
  ) {
    return { ok: false, reason: "invalid" }
  }
  const timestamp = Number(rawTimestamp)
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000)
  const skew = options.skewSeconds ?? INTERNAL_PRINCIPAL_SKEW_SECONDS
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > skew) {
    return { ok: false, reason: "stale" }
  }
  const expected = signInternalPrincipal(options.secret, {
    timestamp,
    scope: options.scope,
    user,
    ...(session !== undefined ? { session } : {}),
  })
  const left = Buffer.from(expected, "hex")
  const right = Buffer.from(assertion, "hex")
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return { ok: false, reason: "forged" }
  }
  return { ok: true, principal: { user, ...(session !== undefined ? { session } : {}) } }
}
