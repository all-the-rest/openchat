import { EVENT } from "@openchat/contracts"
import type { HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-normalize"
import type { Sanitize } from "./hans-sanitize"
import { readHansSse, type HansFrame } from "./hans-sse"

/**
 * Consumer for Hans' global SSE stream (`GET /api/events`, hans#51).
 *
 * One lazily-started background loop per adapter feeds `HansEvents` with only
 * the event types the contract can represent truthfully and the adapter does
 * not already synthesize from per-turn SSE or local replies. Envelope ids
 * stay the HansEvents `hans-N` counter ids; Hans' `evt_<seq>` id is used only
 * for `?since=` resume. Everything else is dropped at the translate step.
 */
export const HANS_GLOBAL_EVENTS_INITIAL_DELAY_MS = 250
export const HANS_GLOBAL_EVENTS_MAX_DELAY_MS = 30_000

/** Contract ids stay bounded; malformed overlong ids fail closed. */
const MAX_ID = 200
/** Bounded passthrough metadata (outcomes, field names, automation labels). */
const MAX_TEXT = 200

export type HansGlobalEventsDelay = (
  delayMs: number,
  signal: AbortSignal,
) => Promise<void>

export interface HansGlobalEventsOptions {
  /** Injectable backoff wait; defaults to an abortable timer. */
  delay?: HansGlobalEventsDelay
  initialDelayMs?: number
  maxDelayMs?: number
}

export interface HansGlobalEvent {
  type: string
  data: Record<string, unknown>
}

function defaultDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, delayMs)
    // A pending backoff alone must never keep a process/test alive (Node timers).
    ;(timer as unknown as { unref?: () => void }).unref?.()
    signal.addEventListener("abort", done, { once: true })
  })
}

/**
 * Per-owner sequence from the envelope (or its `evt_<seq>` id). Only safe
 * integers count on either path: a finite-but-unsafe `seq` (e.g. 1e21) or an
 * `evt_` id whose digits overflow to Infinity must never poison `lastSeq`.
 */
export function hansGlobalSeq(frame: HansFrame): number | undefined {
  const seq = frame.seq
  if (typeof seq === "number" && Number.isSafeInteger(seq) && seq >= 0) {
    return seq
  }
  const id = typeof frame.id === "string" ? frame.id : ""
  const match = /^evt_(\d+)$/.exec(id)
  if (match) {
    const parsed = Number(match[1])
    if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed
  }
  return undefined
}

function boundedId(value: unknown, sanitize: Sanitize): string | undefined {
  const raw = idText(value)
  if (!raw) return undefined
  const clean = sanitize(raw)
  return clean.length > 0 && clean.length <= MAX_ID ? clean : undefined
}

function boundedText(value: unknown, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value)
  if (clean.length === 0) return undefined
  return clean.length <= MAX_TEXT ? clean : clean.slice(0, MAX_TEXT)
}

function finiteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined
}

function sessionIDOf(data: Record<string, unknown>, sanitize: Sanitize) {
  return boundedId(data.sessionId ?? data.sessionID, sanitize)
}

/**
 * Fields of `session.updated` the adapter cannot synthesize itself: the
 * contract has no `model`/`paused` session fields (pin/archive landed with
 * #80, but a broadcast field list still cannot carry their new values),
 * while a `title` rename returns the full `SessionInfo` to the initiating
 * caller. Title-only updates are therefore dropped; a flags-only broadcast
 * forwards the field names so other clients re-read the row.
 */
const UNSYNTHESIZABLE_SESSION_FIELDS = new Set([
  "model",
  "pinned",
  "archived",
  "paused",
])

/**
 * Maps one Hans global envelope onto a contract (or extension) event, or
 * returns `undefined` to drop it. Dropped types and their local coverage:
 *
 * - `message.added`, `run.started|finished|failed|interrupted`: synthesized
 *   per turn by `HansRun` (execution/text/tool events); the global payloads
 *   carry no delta content, so mapping them would invent transcript state.
 * - `permission.asked|replied`, `form.asked|replied`: synthesized from gate
 *   turn frames and local replies behind the at-most-once gate tracker.
 * - `queue.*` is mapped to the contract inbox types below (the adapter emits
 *   no inbox events of its own), except this mapping note: text is not in the
 *   Hans payload, so enqueued entries announce ids only.
 * - `handoff.requested`: no contract type; the denial reaches the transcript
 *   as turn text.
 * - `resync_required`: handled by the consumer loop (seq reset), never emitted.
 */
export function translateHansGlobalEvent(
  frame: HansFrame,
  sanitize: Sanitize,
): HansGlobalEvent | undefined {
  const type = typeof frame.type === "string" ? frame.type : ""
  const data = asRecord(frame.data) ?? {}

  switch (type) {
    case "session.created": {
      // No local emitter: createSession/forkSession return the row but emit
      // nothing, so forwarding cannot duplicate an adapter event.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      const out: Record<string, unknown> = { sessionID }
      const agent = boundedText(data.agent, sanitize)
      if (agent) out.agent = agent
      return { type: EVENT.sessionCreated, data: out }
    }
    case "session.deleted": {
      // Extension type (no EVENT constant, no web consumer yet); the adapter
      // deletes without emitting, so this is the only push signal.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      return { type: "session.deleted", data: { sessionID } }
    }
    case "session.updated": {
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID || !Array.isArray(data.fields)) return undefined
      // Dedup (first-seen order) and cap at the allowlist size: the payload
      // array is untrusted and must not balloon the forwarded envelope.
      const fields = [
        ...new Set(
          data.fields
            .map((field) => (typeof field === "string" ? sanitize(field) : ""))
            .filter((field) => UNSYNTHESIZABLE_SESSION_FIELDS.has(field)),
        ),
      ].slice(0, UNSYNTHESIZABLE_SESSION_FIELDS.size)
      if (fields.length === 0) return undefined
      return { type: "session.updated", data: { sessionID, fields } }
    }
    case "session.compacted": {
      // The adapter's compact() emits nothing; Hans publishes only for a newly
      // stored compaction. No summary/reason rides the payload, so none is
      // invented (the web defaults the reason to manual).
      const sessionID = sessionIDOf(data, sanitize)
      const compactionId = boundedId(data.compactionId, sanitize)
      if (!sessionID || !compactionId) return undefined
      return {
        type: EVENT.compactionEnded,
        data: { sessionID, compactionId },
      }
    }
    case "queue.enqueued": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      const out: Record<string, unknown> = {
        sessionID,
        messageID,
        kind: "user",
        delivery: "queue",
      }
      const created = finiteCount(frame.created)
      if (created !== undefined) out.created = created
      return { type: EVENT.inboxEnqueued, data: out }
    }
    case "queue.delivered": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      return { type: EVENT.inboxDelivered, data: { sessionID, messageID } }
    }
    case "queue.cancelled": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      return { type: EVENT.inboxCancelled, data: { sessionID, messageID } }
    }
    case "automation.delivered": {
      const sessionID = sessionIDOf(data, sanitize)
      const automationId = boundedId(data.automationId, sanitize)
      if (!sessionID || !automationId) return undefined
      return {
        type: "automation.delivered",
        data: { sessionID, automationId },
      }
    }
    case "automation.run.finished": {
      // Extension type: ids/metadata only; detail lives in the run-history
      // API (OpenChat #77), never in this payload.
      const automationId = boundedId(data.automationId, sanitize)
      if (!automationId) return undefined
      const out: Record<string, unknown> = { automationId }
      const run = finiteCount(data.run)
      if (run !== undefined) out.run = run
      for (const key of ["outcome", "trigger", "action"] as const) {
        const value = boundedText(data[key], sanitize)
        if (value) out[key] = value
      }
      const durationMs = finiteCount(data.durationMs)
      if (durationMs !== undefined) out.durationMs = durationMs
      return { type: "automation.run.finished", data: out }
    }
    default:
      // message.added / run.* / permission.* / form.* / handoff.requested /
      // resync_required: covered by local synthesis (see the table above) or
      // handled by the consumer loop; drop without emitting.
      return undefined
  }
}

/**
 * Lazily-started, single-flight consumer loop. Construction fetches nothing;
 * `ensureStarted` (called from `HansBackend.subscribe`) opens the one stream.
 * Failures — including 401/403 misconfiguration — stay internal: the loop
 * backs off and retries, never throwing into `subscribe()` and never logging
 * credentials. Production lifetime is the process; tests call `dispose()`.
 */
export class HansGlobalEventsConsumer {
  private readonly delay: HansGlobalEventsDelay
  private readonly initialDelayMs: number
  private readonly maxDelayMs: number
  private readonly stopSignal = new AbortController()
  private started = false
  private disposed = false
  private controller?: AbortController
  private lastSeq?: number
  private nextDelayMs: number

  constructor(
    private readonly client: HansClient,
    private readonly emit: (type: string, data: Record<string, unknown>) => void,
    options: HansGlobalEventsOptions = {},
  ) {
    this.delay = options.delay ?? defaultDelay
    this.initialDelayMs = Math.max(
      0,
      options.initialDelayMs ?? HANS_GLOBAL_EVENTS_INITIAL_DELAY_MS,
    )
    this.maxDelayMs = Math.max(
      this.initialDelayMs,
      options.maxDelayMs ?? HANS_GLOBAL_EVENTS_MAX_DELAY_MS,
    )
    this.nextDelayMs = this.initialDelayMs
  }

  /** Opens the single background stream; later calls are no-ops. */
  ensureStarted(): void {
    if (this.started || this.disposed) return
    this.started = true
    void this.run()
  }

  /** Stops the loop and aborts any in-flight fetch/sleep. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopSignal.abort()
    this.controller?.abort()
  }

  private handleFrame(frame: HansFrame): void {
    // Any successfully parsed frame proves the stream is healthy again.
    this.nextDelayMs = this.initialDelayMs
    const seq = hansGlobalSeq(frame)
    if (frame.type === "resync_required") {
      // Replay gap: reset seq tracking and swallow (no contract resync type).
      // Swallowing does not reconnect the browser EventSource — the BFF queue
      // stays open — so recovery is the next snapshot/reload.
      this.lastSeq = seq
      return
    }
    if (seq !== undefined) {
      if (this.lastSeq !== undefined && seq <= this.lastSeq) return
      this.lastSeq = seq
    }
    const event = translateHansGlobalEvent(frame, this.client.sanitize)
    if (event) this.emit(event.type, event.data)
  }

  private async run(): Promise<void> {
    while (!this.disposed) {
      const controller = new AbortController()
      this.controller = controller
      const stop = () => controller.abort()
      this.stopSignal.signal.addEventListener("abort", stop, { once: true })
      try {
        const path =
          this.lastSeq === undefined
            ? "/api/events"
            : `/api/events?since=${this.lastSeq}`
        const response = await this.client.openStream(
          "GET",
          path,
          undefined,
          controller.signal,
        )
        await readHansSse(
          response,
          (frame) => {
            this.handleFrame(frame)
            return true
          },
          {
            idleTimeoutMs: this.client.streamIdleTimeoutMs,
            signal: controller.signal,
            abort: () => controller.abort(),
          },
        )
      } catch {
        // Internal only: Hans down, auth misconfigured, idle timeout or a
        // malformed stream all retry with backoff below.
      } finally {
        this.stopSignal.signal.removeEventListener("abort", stop)
        if (this.controller === controller) this.controller = undefined
      }
      if (this.disposed) return
      const waitMs = this.nextDelayMs
      this.nextDelayMs = Math.min(this.maxDelayMs, this.nextDelayMs * 2 || this.initialDelayMs)
      try {
        await this.delay(waitMs, this.stopSignal.signal)
      } catch {
        // An injected delay may reject on abort; the loop check decides.
      }
    }
  }
}
