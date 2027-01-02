/**
 * Which principal owns which chat session (#99).
 *
 * The BFF needs this for events it authors itself: a document receipt is
 * published from the internal artifact route, which carries a bearer token but
 * no Hans identity, so the session id in the event is the only way back to the
 * user whose stream must receive it. The registry is bounded: a long-lived
 * server must not grow one entry per session it ever saw.
 *
 * Boot and list registration require authoritative owned-session inventory;
 * a readable inventory is not proof of ownership. Creation records the
 * backend-created session for its principal. A deletion forgets the id again.
 */

import type { ChatBackend } from "@openchat/opencode"
import type { EnvConfig } from "./env"

/** A partial or unavailable inventory cannot establish owner provenance. */
export async function readOwnedSessionInventory(
  config: EnvConfig, backend: ChatBackend, principal: string, ownerPrincipal?: string,
): Promise<Set<string> | undefined> {
  if (!backend.listOwnedSessionIDs || (config.BACKEND_MODE === "hans" &&
      !config.HANS_SSO_HEADER && config.AUTH_MODE !== "basic" &&
      principal !== ownerPrincipal)) return undefined
  try {
    const ids = await backend.listOwnedSessionIDs({ requireComplete: true })
    if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.length > 0) ||
        new Set(ids).size !== ids.length) return undefined
    return new Set(ids)
  } catch {
    return undefined
  }
}

/** Entries kept before the oldest one is dropped. */
export const SESSION_OWNERS_CAPACITY = 10_000

export class SessionOwners {
  /** Insertion-ordered; a re-record refreshes the entry to the newest slot. */
  private readonly owners = new Map<string, string>()
  private readonly capacity: number

  constructor(capacity: number = SESSION_OWNERS_CAPACITY) {
    this.capacity = Number.isSafeInteger(capacity) && capacity > 0 ? capacity : 1
  }

  /**
   * Records (or refreshes) one session's owner, dropping the oldest past the
   * cap. Only authoritative backend results call this; the first principal to
   * claim a session keeps it, so a later stray hint or bug can never re-route
   * an established session's events.
   */
  record(sessionID: string, principal: string): void {
    if (sessionID.length === 0 || principal.length === 0) return
    const existing = this.owners.get(sessionID)
    if (existing !== undefined && existing !== principal) return
    // Re-insert so a still-active session is not the next one evicted.
    this.owners.delete(sessionID)
    this.owners.set(sessionID, principal)
    while (this.owners.size > this.capacity) {
      const oldest = this.owners.keys().next().value
      if (oldest === undefined) break
      this.owners.delete(oldest)
    }
  }

  owner(sessionID: string): string | undefined {
    return this.owners.get(sessionID)
  }

  forget(sessionID: string): void {
    this.owners.delete(sessionID)
  }

  clear(): void {
    this.owners.clear()
  }

  /** Current entry count; exposed for bounds tests. */
  get size(): number {
    return this.owners.size
  }
}
