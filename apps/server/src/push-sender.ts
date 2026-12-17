/**
 * Web Push transport (#76). The only payload fields are `kind`, `url` and
 * `tag`; the service worker supplies localized copy locally. A dead endpoint
 * (404/410) is reported to the notifier so it can prune the store.
 */
import { createHash } from "node:crypto"
import { sendNotification, setVapidDetails, WebPushError } from "web-push"
import type { PushSubscription as WebPushSubscription } from "web-push"
import type { PushKind, PushPayload, PushSubscriptionRecord } from "@openchat/contracts"

/** Short-lived: a notification about a completed turn should not resurface days later. */
export const PUSH_TTL_SECONDS = 60
const MAX_TAG_BYTES = 32

export interface PushSendResult {
  status: number
  gone: boolean
}

export interface PushSender {
  send(subscription: PushSubscriptionRecord, payload: PushPayload): Promise<PushSendResult>
}

/**
 * Same-origin path only. Rejected paths collapse to "/" rather than leaking an
 * absolute URL into a lock-screen notification.
 */
function safePath(value: string): string {
  // Exactly one leading slash: `//host` is protocol-relative, not a path.
  if (value.length <= 256 && /^\/(?!\/)[A-Za-z0-9/_-]*$/.test(value)) return value
  return "/"
}

/** Stable and bounded so it can serve as both the web-push topic and SW tag. */
export function pushTag(event: string, id: string): string {
  const digest = createHash("sha256")
    .update(`${event}\u0000${id}`)
    .digest("base64url")
  return digest.slice(0, MAX_TAG_BYTES)
}

export function buildPushPayload(kind: PushKind, url: string, id: string): PushPayload {
  return { kind, url: safePath(url), tag: pushTag(kind, id) }
}

export function isGoneStatus(status: number): boolean {
  return status === 404 || status === 410
}

/**
 * Real sender. `setVapidDetails` validates the operator's keys once at boot;
 * its error is replaced by a fixed message so a bad value never reaches a log.
 */
export function createWebPushSender(vapid: {
  VAPID_SUBJECT: string
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY: string
}): PushSender {
  try {
    setVapidDetails(vapid.VAPID_SUBJECT, vapid.VAPID_PUBLIC_KEY, vapid.VAPID_PRIVATE_KEY)
  } catch {
    throw new Error("VAPID configuration is invalid")
  }
  return {
    async send(subscription, payload) {
      try {
        const response = await sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
          } as WebPushSubscription,
          JSON.stringify(payload),
          { TTL: PUSH_TTL_SECONDS, topic: payload.tag },
        )
        return { status: response.statusCode, gone: false }
      } catch (error) {
        if (error instanceof WebPushError) {
          return { status: error.statusCode, gone: isGoneStatus(error.statusCode) }
        }
        throw error
      }
    },
  }
}

export interface FakePushSender extends PushSender {
  /** Every attempted delivery, with only the minimal payload and send options. */
  readonly sent: Array<{
    userId: string
    endpoint: string
    payload: PushPayload
    TTL: number
    topic: string
  }>
  /** Per-endpoint upstream status; 404/410 prune, other failures throw. */
  readonly statuses: Map<string, number>
}

/** Deterministic in-process sender for fake mode, E2E and unit tests. */
export function createFakeSender(): FakePushSender {
  const sent: FakePushSender["sent"] = []
  const statuses = new Map<string, number>()
  return {
    sent,
    statuses,
    async send(subscription, payload) {
      const status = statuses.get(subscription.endpoint) ?? 201
      sent.push({
        userId: subscription.userId,
        endpoint: subscription.endpoint,
        payload,
        TTL: PUSH_TTL_SECONDS,
        topic: payload.tag,
      })
      if (isGoneStatus(status)) return { status, gone: true }
      if (status >= 400) throw new Error(`push service rejected delivery with ${status}`)
      return { status, gone: false }
    },
  }
}

/** Live host without VAPID: no notifier runs, so this sender is never called. */
export function createNoopSender(): PushSender {
  return {
    async send() {
      return { status: 503, gone: false }
    },
  }
}
