/**
 * One event hub per principal (#99).
 *
 * Hans scopes sessions and its event bus to the authenticated owner, so a
 * single server-wide observer can only ever see one user's turns. Instead each
 * principal that OpenChat serves gets its own hub, created lazily and kept for
 * the process lifetime:
 *
 * - the hub is created inside that principal's identity context, so the
 *   observer's Hans stream and its fallback retries run as that principal;
 * - the observer publishes the merged stream that `/api/events` forwards and
 *   the notifier fans out to push devices;
 * - the notifier is bound to the same principal, so an event on one hub can
 *   never notify another user's devices.
 *
 * `emitForSession` is the bridge for BFF-authored events (document receipts)
 * that arrive without an identity context: the session's recorded owner picks
 * the hub. An unknown session is dropped with one fixed warning, never with an
 * id or content.
 */
import type { EventEnvelope } from "@openchat/contracts"
import type { ChatBackend } from "@openchat/opencode"
import { runWithHansUser } from "@openchat/opencode"

import type { FallbackEngine } from "./fallback-engine"
import { FallbackObserver } from "./fallback-observer"
import { PushNotifier } from "./push-notifier"
import type { PushStore } from "./push-store"
import type { PushSender } from "./push-sender"
import type { SessionOwners } from "./session-owners"

/** Push wiring for every hub; omitted when push is not configured. */
export interface PrincipalEventsPush {
  store: PushStore
  sender: PushSender
  /** Session-mode principal merge (#94), passed to each notifier. */
  mergedPrincipal?: { target: string; legacy: readonly string[] }
}

export interface PrincipalEventsDeps {
  backend: Pick<ChatBackend, "subscribe">
  engine: Pick<FallbackEngine, "observe" | "onFailure" | "onSuccess" | "forget">
  /** Session ownership; `emitForSession` needs it. */
  owners?: SessionOwners
  push?: PrincipalEventsPush
  /** Boot/log sink; defaults to the server's `console.warn` prefix. */
  warn?: (message: string) => void
  /** Injectable reconnect delay; tests shorten it. */
  reconnectMs?: number
  hostEvent?: (principal: string, event: EventEnvelope) => EventEnvelope | undefined
}

interface Hub {
  observer: FallbackObserver
  notifier?: PushNotifier
  dispose(): void
}

/** Fixed text: an unknown session names no id, principal or content. */
export const UNKNOWN_SESSION_EVENT = "dropped an event for an unknown session"

function endedStream(): AsyncIterable<EventEnvelope> {
  return {
    [Symbol.asyncIterator]: async function* () {
      // Ends immediately; the SSE route closes the response and the client retries.
    },
  }
}

export class PrincipalEvents {
  private readonly hubs = new Map<string, Hub>()
  private readonly deps: PrincipalEventsDeps
  private readonly warn: (message: string) => void
  private droppedWarned = false
  private stopped = false

  constructor(deps: PrincipalEventsDeps) {
    this.deps = deps
    this.warn = deps.warn ?? ((message) => console.warn(`[openchat] ${message}`))
  }

  /**
   * Creates and starts the principal's hub on first use; later calls are
   * no-ops. The async observer/notifier loops are started inside
   * `runWithHansUser(principal, ...)` and inherit that context, so every Hans
   * call they make later (stream open, reconnect, retry prompt) carries the
   * principal instead of the service credential.
   */
  ensure(principal: string): void {
    if (this.stopped || this.hubs.has(principal)) return
    let hub: Hub | undefined
    runWithHansUser(principal, () => {
      const observer = new FallbackObserver({
        backend: this.deps.backend,
        engine: this.deps.engine,
        warn: this.warn,
        reconnectMs: this.deps.reconnectMs,
        hostEvent: (event) => {
          const changed = this.deps.hostEvent?.(principal, event)
          if (changed) observer.emit(changed)
        },
      })
      observer.start()
      const push = this.deps.push
      let notifier: PushNotifier | undefined
      if (push !== undefined) {
        notifier = new PushNotifier({
          events: observer,
          store: push.store,
          sender: push.sender,
          mergedPrincipal: push.mergedPrincipal,
          principal,
          warn: this.warn,
          reconnectMs: this.deps.reconnectMs,
        })
        notifier.start()
      }
      hub = {
        observer,
        notifier,
        dispose: () => {
          notifier?.stop()
          observer.stop()
        },
      }
    })
    if (hub !== undefined) this.hubs.set(principal, hub)
  }

  /** Browser-facing stream of one principal, after the engine's transformations. */
  subscribe(
    principal: string,
    signal?: AbortSignal,
    onClose?: () => void,
  ): AsyncIterable<EventEnvelope> {
    this.ensure(principal)
    const hub = this.hubs.get(principal)
    // After stop() there is no hub; an ended stream is the honest answer (the
    // SSE client retries on its own, like after a host drop).
    if (hub === undefined) return endedStream()
    return hub.observer.subscribe(signal, onClose)
  }

  /** Publishes a BFF-authored event to one principal's stream. */
  emit(principal: string, event: EventEnvelope): void {
    this.ensure(principal)
    this.hubs.get(principal)?.observer.emit(event)
  }

  /**
   * Publishes a BFF-authored event to the stream of the principal that owns
   * its session. Unknown sessions (and events without one) are dropped.
   */
  emitForSession(event: EventEnvelope): void {
    const sessionID = event.data.sessionID
    const owner =
      typeof sessionID === "string" ? this.deps.owners?.owner(sessionID) : undefined
    if (owner === undefined) {
      // One line per process, no ids: a receipt storm must not flood the log.
      if (!this.droppedWarned) {
        this.droppedWarned = true
        this.warn(UNKNOWN_SESSION_EVENT)
      }
      return
    }
    this.emit(owner, event)
  }

  /**
   * Ends one principal's hub and forgets it (#187): a disabled account must
   * lose its open SSE stream, its host subscription and its push notifier.
   * The next authenticated request would create a fresh hub, which is why the
   * account check runs before any route can do that.
   */
  revoke(principal: string): boolean {
    const hub = this.hubs.get(principal)
    if (hub === undefined) return false
    this.hubs.delete(principal)
    hub.dispose()
    return true
  }

  /** Stops every hub's loops and forgets them. Idempotent. */
  stop(): void {

    this.stopped = true
    for (const hub of this.hubs.values()) hub.dispose()
    this.hubs.clear()
  }
}

interface RevocableEvents {
  revoke(principal: string): boolean
}

interface RevocablePush {
  list(user: string): readonly { endpoint: string }[]
  remove(user: string, endpoint: string): boolean
}

/**
 * One principal revocation for account disable and deletion (#187): ends the
 * SSE hub and drops every push registration of the account.
 */
export function createPrincipalRevoker(
  events: RevocableEvents,
  push: RevocablePush,
): (principal: string) => void {
  return (principal) => {
    events.revoke(principal)
    for (const subscription of push.list(principal)) {
      push.remove(principal, subscription.endpoint)
    }
  }
}
