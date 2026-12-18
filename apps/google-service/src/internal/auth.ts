import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Internal bearer check (#106). The BFF is the only caller of
 * `/internal/google/*`; the token is shared through the deployment env and
 * never appears in a URL.
 *
 * Both sides are hashed before `timingSafeEqual`, so a length mismatch cannot
 * short-circuit and leak the expected token's length by timing. The
 * comparison is constant-time for equal-length digests by construction.
 */
export const BEARER_PREFIX = "Bearer "
export const MIN_INTERNAL_TOKEN_LENGTH = 32

export function bearerToken(header: string | undefined): string {
  if (header === undefined || !header.startsWith(BEARER_PREFIX)) return ""
  return header.slice(BEARER_PREFIX.length)
}

export function constantTimeTokenEqual(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

/** Boot-time fail-closed token check; the message names the variable only. */
export function requireInternalToken(value: string | undefined): string {
  const token = value?.trim() ?? ""
  if (token.length < MIN_INTERNAL_TOKEN_LENGTH) {
    throw new Error(
      `GOOGLE_INTERNAL_TOKEN must be at least ${MIN_INTERNAL_TOKEN_LENGTH} characters`,
    )
  }
  return token
}
