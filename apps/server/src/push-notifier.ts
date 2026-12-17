/**
 * Server-owned notification fan-out (#76).
 *
 * One subscription to the merged BFF event stream feeds every browser/device,
 * so a closed tab still receives a notification. Triggers are mapped from event
 * ids only: no prompt, message, output, permission detail or title ever enters
 * the push payload. A bounded id set suppresses duplicate reports and retries.
 */
import { EVENT } from "@openchat/contracts"
import type {
  EventEnvelope, PushCategory, PushKind, PushPayload, PushSubscriptionRecord,
} from "@openchat/contracts"
import type { EventSource } from "./events-route"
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
  events: EventSource
  store: PushStore
  sender: PushSender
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
    for (const subscription of this.deps.store.all()) {
      const preferences = this.deps.store.getPreferences(subscription.userId)
      if (!preferences.enabled || !preferences[trigger.category]) continue
      void this.deliver(subscription, payload).catch(() => {
        this.warn("push delivery failed")
      })
    }
  }

  private async deliver(subscription: PushSubscriptionRecord, payload: PushPayload): Promise<void> {
    const result = await this.deps.sender.send(subscription, payload)
    if (result.gone) this.deps.store.remove(subscription.userId, subscription.endpoint)
  }
}
