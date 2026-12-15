import { EVENT } from "@openchat/contracts"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-normalize"
import type { Sanitize } from "./hans-sanitize"
import { readHansSse, yieldTurn, type HansFrame } from "./hans-sse"

/** Consumer for Hans' global SSE stream (`GET /api/events`, hans#51): one lazy
 * loop feeds `HansEvents` only non-synthesized types; ids stay `hans-N`. */
export const HANS_GLOBAL_EVENTS_INITIAL_DELAY_MS = 250
export const HANS_GLOBAL_EVENTS_MAX_DELAY_MS = 30_000
export const HANS_GLOBAL_EVENTS_SUSTAINED_MS = 30_000 // sustained-connection uptime reset
export const HANS_GLOBAL_EVENTS_SUSTAINED_FRAMES = 100 // …or this many frames, whichever first
/** Frames between yields so subscribers drain inside one coalesced chunk. */
const FRAMES_BETWEEN_YIELDS = 64

const MAX_ID = 200 // contract ids stay bounded; malformed overlong ids fail closed
const MAX_TEXT = 200 // bounded passthrough metadata (outcomes, field names, labels)

/** Injected seams must never kill the loop: fall back when they throw. */
function guardedCall(fn: () => number, fallback: () => number): number {
  try {
    const value = fn()
    return Number.isFinite(value) ? value : fallback()
  } catch {
    return fallback()
  }
}

export type HansGlobalEventsDelay = (
  delayMs: number,
  signal: AbortSignal,
) => Promise<void>

export interface HansGlobalEventsOptions {
  /** Injectable backoff wait; defaults to an abortable timer. */
  delay?: HansGlobalEventsDelay
  initialDelayMs?: number
  maxDelayMs?: number
  random?: () => number // jitter source in [0,1] (tests pin it); default Math.random
  now?: () => number // sustained-check clock (tests advance it); default Date.now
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

/** Per-owner sequence from the envelope/`evt_<seq>` id; only safe integers count. */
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

/** `session.updated` fields the adapter cannot synthesize: broadcasts carry
 * names only (never values); title-only updates drop, others forward names. */
const UNSYNTHESIZABLE_SESSION_FIELDS = new Set([
  "model",
  "pinned",
  "archived",
  "paused",
])

/** Maps one envelope onto a contract event or `undefined` to drop: locally
 * synthesized types drop; `queue.*` maps to inbox (ids only); resync is
 * loop-handled, never emitted. */
export function translateHansGlobalEvent(
  frame: HansFrame,
  sanitize: Sanitize,
): HansGlobalEvent | undefined {
  const type = typeof frame.type === "string" ? frame.type : ""
  const data = asRecord(frame.data) ?? {}

  switch (type) {
    case "session.created": {
      // No local emitter, so forwarding cannot duplicate an adapter event.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      const out: Record<string, unknown> = { sessionID }
      const agent = boundedText(data.agent, sanitize)
      if (agent) out.agent = agent
      return { type: EVENT.sessionCreated, data: out }
    }
    case "session.deleted": {
      // The adapter deletes without emitting, so this is the only push signal.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      return { type: EVENT.sessionDeleted, data: { sessionID } }
    }
    case "session.updated": {
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID || !Array.isArray(data.fields)) return undefined
      // Dedup (first-seen) and cap: the payload array is untrusted.
      const fields = [
        ...new Set(
          data.fields
            .map((field) => (typeof field === "string" ? sanitize(field) : ""))
            .filter((field) => UNSYNTHESIZABLE_SESSION_FIELDS.has(field)),
        ),
      ].slice(0, UNSYNTHESIZABLE_SESSION_FIELDS.size)
      if (fields.length === 0) return undefined
      return { type: EVENT.sessionUpdated, data: { sessionID, fields } }
    }
    case "session.compacted": {
      // `compact()` emits nothing; no summary/reason rides the payload.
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
        type: EVENT.automationDelivered,
        data: { sessionID, automationId },
      }
    }
    case "automation.run.finished": {
      // Ids/metadata only; detail lives in the run-history API, never here.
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
      return { type: EVENT.automationRunFinished, data: out }
    }
    default:
      // message.added / run.* / permission.* / form.* / handoff.requested /
      // resync_required: covered by local synthesis (see the table above) or
      // handled by the consumer loop; drop without emitting.
      return undefined
  }
}

/** Lazily-started single-flight loop; failures stay internal (backoff/retry). */
export class HansGlobalEventsConsumer {
  private readonly delay: HansGlobalEventsDelay
  private readonly initialDelayMs: number
  private readonly maxDelayMs: number
  private readonly random: () => number
  private readonly now: () => number
  private readonly stopSignal = new AbortController()
  private started = false
  private disposed = false
  private controller?: AbortController
  private lastSeq?: number
  private nextDelayMs: number
  private framesThisConnection = 0
  private connectedAtMs: number
  private connectedThisAttempt = false
  private loopPromise?: Promise<void>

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
    this.random = options.random ?? Math.random
    this.now = options.now ?? (() => Date.now())
    this.connectedAtMs = guardedCall(() => this.now(), Date.now)
  }

  /** Resolves once the loop has exited (dispose during hanging headers). */
  whenStopped(): Promise<void> {
    return this.loopPromise ?? Promise.resolve()
  }

  /** Opens the single background stream; later calls are no-ops. */
  ensureStarted(): void {
    if (this.started || this.disposed) return
    this.started = true
    this.loopPromise = this.run()
  }

  /** Stops the loop and aborts any in-flight fetch/sleep. Idempotent. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stopSignal.abort()
    this.controller?.abort()
  }

  /** Sustained reset only for a connection established this attempt. */
  private noteSustained(): void {
    if (
      this.framesThisConnection >= HANS_GLOBAL_EVENTS_SUSTAINED_FRAMES ||
      (this.connectedThisAttempt &&
        guardedCall(() => this.now(), Date.now) - this.connectedAtMs >=
          HANS_GLOBAL_EVENTS_SUSTAINED_MS)
    ) {
      this.nextDelayMs = this.initialDelayMs
    }
  }

  private handleFrame(frame: HansFrame): void {
    this.framesThisConnection += 1
    this.noteSustained()
    const seq = hansGlobalSeq(frame)
    if (frame.type === "resync_required") {
      // Replay gap: reset seq tracking and swallow (see doc37 guarantees).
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
      this.connectedThisAttempt = false
      this.framesThisConnection = 0 // per-attempt counters: no stale sustained
      const stop = () => controller.abort()
      this.stopSignal.signal.addEventListener("abort", stop, { once: true })
      try {
        const path =
          this.lastSeq === undefined
            ? "/api/events"
            : `/api/events?since=${this.lastSeq}`
        const response = await this.openWithHeaderDeadline(path, controller)
        this.connectedAtMs = guardedCall(() => this.now(), Date.now)
        this.connectedThisAttempt = true
        let framesSinceYield = 0
        await readHansSse(
          response,
          (frame) => {
            this.handleFrame(frame)
            framesSinceYield += 1
            if (framesSinceYield < FRAMES_BETWEEN_YIELDS) return true
            framesSinceYield = 0
            // Yield so subscribers drain instead of sealing on one burst.
            return yieldTurn()
          },
          {
            idleTimeoutMs: this.client.streamIdleTimeoutMs,
            signal: controller.signal,
            abort: () => controller.abort(),
          },
        )
      } catch {
        // Internal only: Hans down/auth/header/idle/malformed all retry below.
      } finally {
        this.stopSignal.signal.removeEventListener("abort", stop)
        if (this.controller === controller) this.controller = undefined
      }
      if (this.disposed) return
      this.noteSustained()
      const baseMs = this.nextDelayMs
      const waitMs = Math.min(
        this.maxDelayMs,
        Math.round(baseMs * (0.5 + (guardedCall(() => this.random(), () => 0) || 0) * 0.5)),
      )
      this.nextDelayMs = Math.min(this.maxDelayMs, baseMs * 2 || this.initialDelayMs)
      try {
        await this.delay(waitMs, this.stopSignal.signal)
      } catch {
        // An injected delay may reject on abort; the loop check decides.
      }
    }
  }

  /** Header-phase deadline as on the turn path: never-answering sockets abort. */
  private openWithHeaderDeadline(
    path: string,
    controller: AbortController,
  ): Promise<Response> {
    return new Promise<Response>((resolve, reject) => {
      let headerTimer: ReturnType<typeof setTimeout> | undefined
      const cleanup = () => {
        if (headerTimer !== undefined) clearTimeout(headerTimer)
        controller.signal.removeEventListener("abort", onAbort)
      }
      // Abort must settle promptly even if fetch ignores the signal.
      const onAbort = () => {
        cleanup()
        reject(new BackendError("unavailable", "Hans backend timed out"))
      }
      controller.signal.addEventListener("abort", onAbort, { once: true })
      if (this.client.streamIdleTimeoutMs > 0) {
        headerTimer = setTimeout(() => {
          controller.abort()
          reject(new BackendError("unavailable", "Hans backend timed out"))
        }, this.client.streamIdleTimeoutMs)
      }
      this.client.openStream("GET", path, undefined, controller.signal).then(
        (value) => {
          cleanup()
          resolve(value)
        },
        (error) => {
          cleanup()
          reject(error)
        },
      )
    })
  }
}
