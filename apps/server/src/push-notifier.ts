/**
 * Server-owned notification fan-out (#76).
 *
 * Each principal's hub runs one notifier subscribed to that principal's merged
 * BFF event stream, so a closed tab still receives a notification and no
 * event can reach another user's devices. Triggers are mapped from event ids
 * only: no prompt, message, output, permission detail or title ever enters the
 * push payload. A bounded id set suppresses duplicate reports and retries.
 */
import { EVENT } from "@openchat/contracts"
import type {
  EventEnvelope, PushCategory, PushKind, PushPayload, PushSubscriptionRecord,
} from "@openchat/contracts"
import type { PushStore } from "./push-store"
import { buildPushPayload } from "./push-sender"
import type { PushSender } from "./push-sender"

export const PUSH_RECONNECT_MS = 1000
const MAX_SEEN = 500

export interface PushTrigger {
  kind: PushKind
  category: PushCategory
  url: string
  /** Stable id used for both dedupe and the collapse tag. */
  id: string
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === "string" && value.length > 0 && value.length <= 256
    ? value
    : undefined
}

const FAILED_OUTCOMES = new Set(["failed", "failure", "error", "cancelled", "canceled", "aborted"])

/** Pure event → trigger mapping; `null` means the event is not a trigger. */
export function mapEventToPush(event: EventEnvelope): PushTrigger | null {
  const data = event.data
  const sessionID = stringField(data, "sessionID")
  if (event.type === EVENT.executionSucceeded || event.type === EVENT.executionFailed) {
    if (!sessionID) return null
    const messageID = stringField(data, "messageID") ?? event.id
    return {
      kind: event.type === EVENT.executionSucceeded ? "turn.finished" : "turn.failed",
      category: "turns",
      url: `/c/${sessionID}`,
      id: `${sessionID}:${messageID}`,
    }
  }
  if (event.type === EVENT.automationRunFinished) {
    const automationID = stringField(data, "automationId")
    if (!automationID) return null
    const run = stringField(data, "run") ?? String(data.run ?? "")
    const outcome = (stringField(data, "outcome") ?? "").toLowerCase()
    return {
      kind: FAILED_OUTCOMES.has(outcome) ? "automation.failed" : "automation.finished",
      category: "automations",
      url: "/tasks",
      id: `${automationID}:${run}`,
    }
  }
  if (event.type === EVENT.permissionAsked) {
    // Gate frames (fake, live and Hans) carry the request as `id`.
    const requestID = stringField(data, "id")
    if (!sessionID || !requestID) return null
    return {
      kind: "permission.requested",
      category: "permissions",
      url: `/c/${sessionID}`,
      id: requestID,
    }
  }
  return null
}

export interface PushNotifierDeps {
  /** The hub's browser-facing stream (its observer for this principal). */
  events: { subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> }
  /**
   * The principal this notifier's hub belongs to. Only this principal's
   * subscription rows may be delivered to; an event on one hub must never
   * notify another user's devices.
   */
  principal: string
  store: PushStore
  sender: PushSender
  /**
   * Session-mode principal merge (#94): the legacy login keys whose rows were
   * merged into `target`. The account id is authoritative once merged, so a
   * legacy row is only the rollback copy and never delivers on its own.
   */
  mergedPrincipal?: { target: string; legacy: readonly string[] }
  /** Injection points for tests; defaults to production values. */
  reconnectMs?: number
  warn?: (message: string) => void
}

export class PushNotifier {
  private readonly deps: PushNotifierDeps
  private readonly reconnectMs: number
  private readonly warn: (message: string) => void
  private readonly seen = new Set<string>()
  private controller?: AbortController
  private started = false
  private stopped = false

  constructor(deps: PushNotifierDeps) {
    this.deps = deps
    this.reconnectMs = deps.reconnectMs ?? PUSH_RECONNECT_MS
    this.warn = deps.warn ?? ((message) => console.warn(`[openchat] ${message}`))
  }

  start(): void {
    if (this.started || this.stopped) return
    this.started = true
    void this.run()
  }

  stop(): void {
    this.stopped = true
    this.controller?.abort()
    this.controller = undefined
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      const controller = new AbortController()
      this.controller = controller
      try {
        for await (const event of this.deps.events.subscribe(controller.signal)) {
          if (this.stopped) return
          this.handle(event)
        }
      } catch {
        // A dropped stream is normal; the loop reconnects like the SSE client.
      }
      this.controller = undefined
      if (this.stopped) return
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, this.reconnectMs)
        controller.signal.addEventListener("abort", () => {
          clearTimeout(timer)
          resolve(undefined)
        }, { once: true })
      })
    }
  }

  /** Handles one envelope; exported on the instance so tests can drive it. */
  handle(event: EventEnvelope): void {
    const trigger = mapEventToPush(event)
    if (trigger === null) return
    const key = `${trigger.kind}:${trigger.id}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    if (this.seen.size > MAX_SEEN) {
      const oldest = this.seen.values().next().value
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    const payload: PushPayload = buildPushPayload(trigger.kind, trigger.url, trigger.id)
    for (const subscription of this.deliveryRows()) {
      const preferences = this.deps.store.getPreferences(subscription.userId)
      if (!preferences.enabled || !preferences[trigger.category]) continue
      void this.deliver(subscription, payload).catch(() => {
        this.warn("push delivery failed")
      })
    }
  }

  /**
   * One row per endpoint, scoped to this notifier's principal. The
   * principal's own rows always count. The merged legacy rows count only on
   * the account's own hub (never on another user's), and the account row wins
   * when both keys hold the same endpoint.
   */
  private deliveryRows(): PushSubscriptionRecord[] {
    const merge = this.deps.mergedPrincipal
    const principal = this.deps.principal
    const includeLegacy = merge !== undefined && merge.target === principal
    const byEndpoint = new Map<string, PushSubscriptionRecord>()
    for (const row of this.deps.store.all()) {
      const own = row.userId === principal
      if (!own && !(includeLegacy && merge.legacy.includes(row.userId))) continue
      const existing = byEndpoint.get(row.endpoint)
      if (!existing || (own && existing.userId !== principal)) {
        byEndpoint.set(row.endpoint, row)
      }
    }
    return [...byEndpoint.values()]
  }

  private async deliver(subscription: PushSubscriptionRecord, payload: PushPayload): Promise<void> {
    const result = await this.deps.sender.send(subscription, payload)
    if (result.gone) this.deps.store.remove(subscription.userId, subscription.endpoint)
  }
}
