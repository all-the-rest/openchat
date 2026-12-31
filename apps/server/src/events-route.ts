import type { Hono } from "hono"
import { EVENT, type EventEnvelope } from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { RouteDeps } from "./routes"
import { SSE_RETRY_FRAME } from "./sse"
import { hasCapabilityIdentity } from "./capability-routes"

/**
 * The already-merged event stream a browser receives. It is principal-aware:
 * every user has their own hub, so a stream is always opened for the
 * authenticated principal of the request (#99).
 */
export interface EventSource {
  /**
   * `onClose` fires when the producer ends this subscription itself — the
   * observer's bounded queue overflowing, a host drop, or an abort — so the
   * route can close a response whose pump is parked on backpressure.
   */
  subscribe(
    principal: string,
    signal?: AbortSignal,
    onClose?: () => void,
  ): AsyncIterable<EventEnvelope>
  /**
   * Optional BFF-authored publication to one principal's stream. The hub owns
   * the queue; a simpler test double may only need `subscribe`.
   */
  emit?(principal: string, event: EventEnvelope): void
  /**
   * Optional BFF-authored publication routed by the event's session owner,
   * for producers that carry no identity context (document receipts).
   */
  emitForSession?(event: EventEnvelope): void
}

function sseHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  }
}

/** Never reveal capability changes where the matching HTTP metadata routes
 * reject the installation identity. Keep unrelated session updates intact. */
function filterCapabilityEvent(event: EventEnvelope, allowed: boolean): EventEnvelope | undefined {
  if (allowed) return event
  if (event.type === EVENT.capabilityRegistryChanged) return undefined
  if (event.type !== EVENT.sessionUpdated) return event
  const fields = event.data.fields
  const hasCapabilityField = Array.isArray(fields) && fields.includes("capabilities")
  if (!hasCapabilityField && !("capabilityRevision" in event.data)) return event
  const data = { ...event.data }
  delete data.capabilityRevision
  if (hasCapabilityField) {
    const remaining = fields.filter((field) => field !== "capabilities")
    if (remaining.length === 0) return undefined
    data.fields = remaining
  }
  return { ...event, data }
}

/**
 * The one SSE proxy. It forwards the authenticated principal's server-owned
 * event stream with the capability identity guard, adds a retry frame and a heartbeat, and tears its
 * subscriber down with the response. Fallback observation and retries live in
 * the per-principal hubs, so a closed browser tab cannot stop a ledger row or
 * a retry.
 */
export function registerEventRoute(app: Hono<AppEnv>, deps: RouteDeps): void {
  const { events, sseHeartbeatMs } = deps
  const allowCapabilityEvents = hasCapabilityIdentity(deps.config) && Boolean(deps.backend.capabilities)

  app.get("/api/events", (c) => {
    const lifecycle = new AbortController()
    const encoder = new TextEncoder()
    let heartbeat: ReturnType<typeof setInterval> | undefined
    let finished = false
    let resumePump: (() => void) | undefined

    const cleanup = () => {
      if (finished) return
      finished = true
      if (heartbeat !== undefined) clearInterval(heartbeat)
      lifecycle.abort()
      // A pump blocked on a full queue must not stay parked after teardown.
      resumePump?.()
    }

    // The producer closed this subscription (queue bound, host drop or abort).
    // Ending the response here is what makes the EventSource reconnect; the
    // pump may be parked on backpressure and needs the wake-up. `cleanup` is
    // idempotent, so a second call after an abort is harmless.
    // The auth middleware ran before this route and set the principal; the
    // subscription must open that principal's hub, never a shared one.
    const principal = c.get("user")
    const subscription = events.subscribe(principal, lifecycle.signal, () => {
      cleanup()
      resumePump?.()
    })

    const onAbort = () => cleanup()
    c.req.raw.signal.addEventListener("abort", onAbort, { once: true })
    if (c.req.raw.signal.aborted) cleanup()

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const waitForCapacity = () => {
          if (controller.desiredSize !== null && controller.desiredSize > 0) {
            return Promise.resolve()
          }
          return new Promise<void>((resolve) => {
            resumePump = resolve
          })
        }
        const write = async (chunk: string) => {
          await waitForCapacity()
          if (finished) return
          controller.enqueue(encoder.encode(chunk))
        }
        const pump = async () => {
          try {
            await write(`${SSE_RETRY_FRAME}\n\n`)
            // A subscription that was already closed (upstream down, abort)
            // must not arm a heartbeat it can never clear.
            if (finished) return
            heartbeat = setInterval(() => {
              // A stalled consumer keeps its events queued in the observer,
              // where the bounded subscriber queue closes the stream and lets
              // EventSource reconnect. Heartbeats must not bypass that bound.
              if (finished) return
              if (controller.desiredSize === null || controller.desiredSize <= 0) return
              try {
                controller.enqueue(encoder.encode(": heartbeat\n\n"))
              } catch {
                cleanup()
              }
            }, sseHeartbeatMs)
            for await (const event of subscription) {
              const filtered = filterCapabilityEvent(event, allowCapabilityEvents)
              if (filtered) await write(`data: ${JSON.stringify(filtered)}\n\n`)
            }
          } catch {
            // The client went away or the server stream stopped; closing is
            // enough, and a reconnect re-reads the transcript snapshot.
          } finally {
            cleanup()
            c.req.raw.signal.removeEventListener("abort", onAbort)
            try {
              controller.close()
            } catch {
              // Already closed by the consumer.
            }
          }
        }
        void pump()
      },
      pull() {
        const resume = resumePump
        resumePump = undefined
        resume?.()
      },
      cancel() {
        cleanup()
      },
    })

    return new Response(body, { headers: sseHeaders() })
  })
}
