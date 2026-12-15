import { EVENT } from "@openchat/contracts"
import { textPartID } from "./part-ids"
import type { HansFrame } from "./hans-sse"
import { serializeArguments } from "./hans-normalize"
import { idText } from "./hans-records"
import { sanitizeDeep, type Sanitize } from "./hans-sanitize"

export interface HansDeltaCallbacks {
  sanitize: Sanitize
  sanitizeStream: Sanitize
  splitStream(text: string): { emit: string; rest: string }
  emit(type: string, data: Record<string, unknown>): void
  sessionID(): string
}

type DeltaKind = "text" | "reasoning"

/**
 * State + translation for Hans provider deltas (`text_delta`,
 * `reasoning_delta`, `tool_args_delta`). Raw fragments are held per
 * (raw message id, kind) so secrets split across frames can be redacted while
 * layout whitespace is preserved. Keeps raw message/tool-call ids internally
 * for dedup and accumulation while sanitizing every id and delta leaving
 * toward the browser.
 */
export class HansDeltas {
  private readonly textSeen = new Set<string>()
  private readonly buffers = new Map<string, string>()
  private readonly streamedArgs = new Map<string, string>()

  constructor(private readonly callbacks: HansDeltaCallbacks) {}

  private clean(text: string): string {
    return this.callbacks.sanitize(text)
  }

  private deltaMessageID(frame: HansFrame): string | undefined {
    return idText(frame.messageId) ?? idText(frame.message_id)
  }

  hasText(rawMessageID: string): boolean {
    return this.textSeen.has(rawMessageID)
  }

  private bufferKey(rawMessageID: string, kind: DeltaKind): string {
    return `${rawMessageID}\u0000${kind}`
  }

  private emitDelta(rawMessageID: string, kind: DeltaKind, delta: string): void {
    if (delta.length === 0) return
    const messageID = this.clean(rawMessageID)
    if (messageID.length === 0) return
    this.callbacks.emit(
      kind === "text" ? EVENT.textDelta : EVENT.reasoningDelta,
      {
        sessionID: this.callbacks.sessionID(),
        messageID,
        partID: this.clean(textPartID(rawMessageID, kind, 0)),
        delta,
      },
    )
  }

  private pushDelta(rawMessageID: string, kind: DeltaKind, fragment: string): void {
    const key = this.bufferKey(rawMessageID, kind)
    const raw = `${this.buffers.get(key) ?? ""}${fragment}`
    const { emit, rest } = this.callbacks.splitStream(raw)
    if (rest.length > 0) this.buffers.set(key, rest)
    else this.buffers.delete(key)
    this.emitDelta(rawMessageID, kind, emit)
  }

  onTextDelta(frame: HansFrame): void {
    const rawId = this.deltaMessageID(frame)
    const rawDelta = typeof frame.delta === "string" ? frame.delta : ""
    if (!rawId || rawDelta.length === 0) return
    this.textSeen.add(rawId)
    this.pushDelta(rawId, "text", rawDelta)
  }

  onReasoningDelta(frame: HansFrame): void {
    const rawId = this.deltaMessageID(frame)
    const rawDelta = typeof frame.delta === "string" ? frame.delta : ""
    if (!rawId || rawDelta.length === 0) return
    this.pushDelta(rawId, "reasoning", rawDelta)
  }

  /** Flushes a message's held text/reasoning buffers before final frames. */
  flushMessage(rawMessageID: string): void {
    this.flushKind(rawMessageID, "text")
    this.flushKind(rawMessageID, "reasoning")
  }

  /** Flushes every held buffer before done/error/interrupt/run end. */
  flushAll(): void {
    for (const key of [...this.buffers.keys()]) {
      const separator = key.indexOf("\u0000")
      const rawId = key.slice(0, separator)
      const kind = key.slice(separator + 1) as DeltaKind
      this.flushKind(rawId, kind)
    }
  }

  private flushKind(rawMessageID: string, kind: DeltaKind): void {
    const key = this.bufferKey(rawMessageID, kind)
    const raw = this.buffers.get(key)
    if (raw === undefined) return
    this.buffers.delete(key)
    this.emitDelta(rawMessageID, kind, this.callbacks.sanitizeStream(raw))
  }

  onToolArgsDelta(frame: HansFrame): void {
    const rawCallID = idText(frame.toolCallId) ?? idText(frame.tool_call_id)
    const fragment = typeof frame.delta === "string" ? frame.delta : ""
    if (!rawCallID || fragment.length === 0) return
    this.streamedArgs.set(rawCallID, `${this.streamedArgs.get(rawCallID) ?? ""}${fragment}`)
  }

  streamedInput(rawCallID: string): string | undefined {
    const raw = this.streamedArgs.get(rawCallID)
    if (raw === undefined) return undefined
    try {
      const parsed: unknown = JSON.parse(raw)
      return serializeArguments(sanitizeDeep(parsed, this.callbacks.sanitizeStream))
    } catch {
      return this.callbacks.sanitizeStream(raw)
    }
  }

  dropArgs(rawCallID: string): void {
    this.streamedArgs.delete(rawCallID)
  }
}
