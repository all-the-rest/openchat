import { AsyncLocalStorage } from "node:async_hooks"

/** Per-request identity forwarded to Hans (SSO header mode, issue #99). */
interface HansIdentity {
  readonly user: string
}

const storage = new AsyncLocalStorage<HansIdentity>()

/**
 * Runs `fn` with the authenticated OpenChat principal. Every Hans call made
 * inside - including streams and background work started here - carries this
 * identity. Calls outside a request (the boot-time global SSE subscription)
 * have none and fall back to the service credential until that stream is
 * made per-user.
 */
export function runWithHansUser<T>(user: string, fn: () => T): T {
  return storage.run({ user }, fn)
}

/** The authenticated principal of the current async context, if any. */
export function currentHansUser(): string | undefined {
  return storage.getStore()?.user
}

/**
 * The server-owned observer's Hans principal (issue #99). It is provisioned as
 * a Hans admin so the boot-time fallback observation keeps seeing every
 * session, while user-facing calls carry the real user. Separate from any
 * OpenChat account id.
 */
export const HANS_OBSERVER_USER = "openchat-observer"
