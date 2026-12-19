/**
 * SSE test client, split out of `helpers.ts` to keep that file under the
 * 400-line ratchet ceiling. Imported from `helpers` (re-exported), so callers
 * keep using `openEvents`/`SseClient` from one place.
 */
import type { Hono } from "hono"
import type { EventEnvelope } from "@openchat/contracts"
import type { AppEnv } from "../src/app"

/**
 * Only `app` is needed; the optional fields mirror `AppUnderTest` so callers
 * can pass a full test server (or a literal with extra fields) unchanged.
 */
export interface SseApp {
  app: Hono<AppEnv>
  backend?: unknown
  config?: unknown
}

export interface SseClient {
  events: EventEnvelope[]
  /** Raw response text, including comment and retry frames. */
  rawText(): string
  /** Waits until an event matching the predicate has arrived. */
  waitFor(predicate: (event: EventEnvelope) => boolean): Promise<EventEnvelope>
  waitForCount(type: string, count: number): Promise<void>
  close(): Promise<void>
}

/**
 * Opens `/api/events` and collects parsed envelopes in the background. The
 * response body stays open until `close()` aborts it.
 */
export async function openEvents(server: SseApp, cookie: string): Promise<SseClient> {
  const abort = new AbortController()
  const response = await server.app.request("/api/events", {
    headers: { cookie },
    signal: abort.signal,
  })
  if (response.status !== 200) throw new Error(`SSE failed with ${response.status}`)
  const body = response.body
  if (!body) throw new Error("SSE response has no body")

  const reader = body.getReader()
  const decoder = new TextDecoder()
  const events: EventEnvelope[] = []
  let raw = ""
  let buffer = ""
  let closed = false

  const pump = (async () => {
    try {
      while (!closed) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        raw += chunk
        buffer += chunk
        let separator = buffer.indexOf("\n\n")
        while (separator >= 0) {
          const frame = buffer.slice(0, separator)
          buffer = buffer.slice(separator + 2)
          for (const line of frame.split("\n")) {
            if (line.startsWith("data: ")) {
              events.push(JSON.parse(line.slice("data: ".length)) as EventEnvelope)
            }
          }
          separator = buffer.indexOf("\n\n")
        }
      }
    } catch {
      // Aborting the request tears the stream down.
    }
  })()

  const waitFor = async (
    predicate: (event: EventEnvelope) => boolean,
  ): Promise<EventEnvelope> => {
    const deadline = Date.now() + 2000
    while (Date.now() <= deadline) {
      const found = events.find(predicate)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(
      `Timed out waiting for an SSE event; received: ${events.map((event) => event.type).join(", ")}`,
    )
  }

  const waitForCount = async (type: string, count: number): Promise<void> => {
    await waitFor(() => events.filter((event) => event.type === type).length >= count)
  }

  const close = async (): Promise<void> => {
    closed = true
    abort.abort()
    await reader.cancel().catch(() => {})
    await pump.catch(() => {})
  }

  return { events, rawText: () => raw, waitFor, waitForCount, close }
}
