/**
 * Web Push transport (#76). The only payload fields are `kind`, `url` and
 * `tag`; the service worker supplies localized copy locally. A dead endpoint
 * (404/410) is reported to the notifier so it can prune the store.
 */
import { createHash } from "node:crypto"
import { generateRequestDetails, setVapidDetails } from "web-push"
import type { PushSubscription as WebPushSubscription } from "web-push"
import type { PushKind, PushPayload, PushSubscriptionRecord } from "@openchat/contracts"
import { assertPublicEndpoint } from "./network-guard"

/** Short-lived: a notification about a completed turn should not resurface days later. */
export const PUSH_TTL_SECONDS = 60
const MAX_TAG_BYTES = 32
/** A push service answers within this; a stuck socket must not hold a turn. */
export const PUSH_SEND_TIMEOUT_MS = 10_000
/** The response body is meaningless to us; read at most this much of it. */
export const PUSH_RESPONSE_MAX_BYTES = 64 * 1024
/** web-push fills these for node's https client; fetch owns them itself. */
const FETCH_OWNED_HEADERS = new Set([
  "connection", "content-length", "host", "keep-alive", "proxy-connection",
  "transfer-encoding", "upgrade",
])

/** Drains a response body up to a hard cap, then cancels the rest. */
async function discardCapped(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<void> {
  if (!body) return
  const reader = body.getReader()
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        return
      }
    }
  } finally {
    reader.releaseLock()
  }
}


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
      // The subscription endpoint is user-controlled. web-push builds the
      // request; we send it ourselves so the destination is checked and the
      // response is bounded (#189).
      const details = generateRequestDetails(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        } as WebPushSubscription,
        JSON.stringify(payload),
        { TTL: PUSH_TTL_SECONDS, topic: payload.tag },
      )
      try {
        await assertPublicEndpoint(details.endpoint)
      } catch {
        // Not a public push service: refuse without touching the network.
        return { status: 403, gone: false }
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(details.headers)) {
        if (!FETCH_OWNED_HEADERS.has(name.toLowerCase())) headers.set(name, String(value))
      }
      const response = await fetch(details.endpoint, {
        method: details.method,
        headers,
        // web-push hands back a Buffer; node's fetch accepts it as a body, the
        // DOM BodyInit type just does not know Buffer.
        body: details.body as unknown as BodyInit,
        redirect: "manual",
        signal: AbortSignal.timeout(PUSH_SEND_TIMEOUT_MS),
      })
      await discardCapped(response.body, PUSH_RESPONSE_MAX_BYTES)
      return { status: response.status, gone: isGoneStatus(response.status) }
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
