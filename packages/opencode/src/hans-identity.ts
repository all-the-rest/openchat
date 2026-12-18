import { AsyncLocalStorage } from "node:async_hooks"

/** Per-request identity forwarded to Hans (SSO header mode, issue #99). */
interface HansIdentity {
  readonly user: string
}

const storage = new AsyncLocalStorage<HansIdentity>()

/**
 * Runs `fn` with the authenticated OpenChat principal. Every Hans call made
 * inside - including streams and background work started here - carries this
 * identity. Production Hans work (request routes, each principal's event hub,
 * the per-principal boot audit) always runs inside such a context; with header
 * forwarding enabled a call outside one fails closed instead of falling back
 * to the service credential.
 */
export function runWithHansUser<T>(user: string, fn: () => T): T {
  return storage.run({ user }, fn)
}

/** The authenticated principal of the current async context, if any. */
export function currentHansUser(): string | undefined {
  return storage.getStore()?.user
}
