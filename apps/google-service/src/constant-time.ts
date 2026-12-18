import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Constant-time comparison of two opaque token strings (#106).
 *
 * Both sides are hashed before `timingSafeEqual`, so a length mismatch cannot
 * short-circuit and leak the expected token's length by timing. Used for the
 * internal bearer, the single-use import token and the CLI consent state.
 */
export function constantTimeTokenEqual(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}
