/**
 * Web Push transport (#76). The only payload fields are `kind`, `url` and
 * `tag`; the service worker supplies localized copy locally. A dead endpoint
 * (404/410) is reported to the notifier so it can prune the store.
 */
import { createHash } from "node:crypto"
import { request as httpsRequest } from "node:https"
import { isIP } from "node:net"
import type { LookupFunction } from "node:net"
import { generateRequestDetails, setVapidDetails } from "web-push"
import type { PushSubscription as WebPushSubscription } from "web-push"
import type { PushKind, PushPayload, PushSubscriptionRecord } from "@openchat/contracts"
import { resolvePublicEndpoint } from "./network-guard"

/** Short-lived: a notification about a completed turn should not resurface days later. */
export const PUSH_TTL_SECONDS = 60
const MAX_TAG_BYTES = 32
/** A push service answers within this; a stuck socket must not hold a turn. */
export const PUSH_SEND_TIMEOUT_MS = 10_000
/** One delivery tries at most this many validated addresses. */
export const PUSH_MAX_ADDRESSES = 4
/** The response body is meaningless to us; read at most this much of it. */
export const PUSH_RESPONSE_MAX_BYTES = 64 * 1024
/** web-push fills these for node's https client; fetch owns them itself. */
const FETCH_OWNED_HEADERS = new Set([
  "connection", "content-length", "host", "keep-alive", "proxy-connection",
  "transfer-encoding", "upgrade",
])

/**
 * One request to the validated address, never a fresh DNS answer: the lookup
 * is pinned while the host name still drives SNI and certificate checks, so a
 * rebinding host cannot swap a public address for an internal one between the
 * check and the connection (#189). The response body is drained up to a hard
 * cap and then dropped.
 */
/** A DNS lookup that answers with the already-validated address, never a query. */
export function pinnedLookup(address: string): LookupFunction {
  const family = isIP(address)
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address, family }])
    else callback(null, address, family)
  }
}

/** A deadline that expired, distinguished from an endpoint that is not public. */
class PushDeadlineError extends Error {}

/**
 * Resolves or rejects when the shared deadline expires. The losing operation
 * is not cancelled (a DNS lookup has no abort), but no caller waits for it.
 */
export function withDeadline<T>(work: Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return Promise.reject(new PushDeadlineError("push delivery deadline exceeded"))
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new PushDeadlineError("push delivery deadline exceeded")),
      remaining,
    )
  })
  return Promise.race([work, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

function sendPinned(
  url: URL,
  address: string,
  init: { method: string; headers: Headers; body?: Uint8Array },
  timeoutMs: number,
): Promise<number> {
  const host = url.hostname.replace(/^\[|\]$/g, "")
  return new Promise((resolve, reject) => {
    const request = httpsRequest(
      {
        hostname: host,
        port: url.port === "" ? 443 : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: init.method,
        headers: Object.fromEntries(init.headers),
        servername: isIP(host) === 0 ? host : undefined,
        signal: AbortSignal.timeout(timeoutMs),
        lookup: pinnedLookup(address),
      },
      (response) => {
        let total = 0
        response.on("data", (chunk: Buffer) => {
          total += chunk.byteLength
          if (total > PUSH_RESPONSE_MAX_BYTES) response.destroy()
        })
        response.on("error", reject)
        response.on("close", () => resolve(response.statusCode ?? 0))
      },
    )
    request.on("error", reject)
    if (init.body) request.write(init.body)
    request.end()
  })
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
      // One budget for resolution and every connection attempt: a host with
      // many unreachable addresses must not multiply the wait.
      const deadline = Date.now() + PUSH_SEND_TIMEOUT_MS
      let url: URL
      let addresses: readonly string[]
      try {
        ;({ url, addresses } = await withDeadline(
          resolvePublicEndpoint(details.endpoint),
          deadline,
        ))
      } catch (failure) {
        if (failure instanceof PushDeadlineError) throw failure
        // Not a public push service: refuse without touching the network.
        return { status: 403, gone: false }
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(details.headers)) {
        if (!FETCH_OWNED_HEADERS.has(name.toLowerCase())) headers.set(name, String(value))
      }
      // web-push hands back a Buffer; the transport writes bytes.
      const body = details.body as unknown as Uint8Array | undefined
      if (body) headers.set("content-length", String(body.byteLength))
      let lastError: unknown
      for (const address of addresses.slice(0, PUSH_MAX_ADDRESSES)) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        try {
          const status = await sendPinned(
            url,
            address,
            { method: details.method, headers, body },
            remaining,
          )
          return { status, gone: isGoneStatus(status) }
        } catch (failure) {
          // A dual-stack host may list an unreachable family first; only the
          // addresses that passed the check are ever tried.
          lastError = failure
        }
      }
      throw lastError ?? new PushDeadlineError("push delivery deadline exceeded")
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
