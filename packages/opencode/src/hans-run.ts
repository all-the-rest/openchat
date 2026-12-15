import { EVENT } from "@openchat/contracts"
import type { ToolPart } from "@openchat/contracts"
import type { BackendErrorCode } from "./errors"
import { textPartID } from "./part-ids"
import type { HansFrame } from "./hans-sse"
import { asRecord, idText, serializeArguments } from "./hans-normalize"
import { sanitizeDeep } from "./hans-sanitize"

function toolName(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback
}

interface ToolRunState {
  name: string
  input: string
  startedAt: number
  messageID: string
}

export interface HansRunCallbacks {
  emit(type: string, data: Record<string, unknown>): void
  now(): number
  sanitize(text: string): string
  onAccepted(messageID: string): void
  onPreError(message: string, code: BackendErrorCode): void
}

export interface HansRunOptions {
  sessionID: string
  slash: boolean
  callbacks: HansRunCallbacks
  /** Aborts this turn's HTTP stream when interrupted. */
  abortStream?: () => void
}

/**
 * Translates one Hans SSE turn into normalized event envelopes. Assistant
 * messages arrive whole per step (no token deltas, Hans #52), so each becomes
 * one `session.text.delta` with the full text. Ids leaving toward the browser
 * are sanitized fail-closed while internal maps keep raw frame ids. A run ends
 * exactly once: `executionFailed`, `interrupted`, or
 * `messageCompleted` + `executionSucceeded`.
 */
export class HansRun {
  private started = false
  private terminal = false
  private failed = false
  private accepted = false
  private awaitingCommand = false
  private interruptedFlag = false
  private lastAssistant?: string
  private pendingTask?: string
  private readonly tools = new Map<string, ToolRunState>()
  private readonly options: HansRunOptions

  constructor(options: HansRunOptions) {
    this.options = options
  }

  /** True when a slash command stream ended without a stored message id. */
  get needsCommandID(): boolean {
    return this.awaitingCommand
  }

  /** Resolves a slash prompt once the backend looked up the command row id. */
  adoptCommand(messageID: string): void {
    if (this.accepted) return
    this.accepted = true
    this.options.callbacks.onAccepted(this.clean(messageID))
  }

  markInterrupted(): void {
    this.interruptedFlag = true
  }
  /** Rolls back `markInterrupted` when the host interrupt request failed. */
  clearInterrupted(): void {
    this.interruptedFlag = false
  }
  /** Aborts the underlying request/stream locally. */
  abortStream(): void {
    this.options.abortStream?.()
  }
  private clean(text: string): string {
    return this.options.callbacks.sanitize(text)
  }
  private cleanSessionID(): string {
    return this.clean(this.options.sessionID)
  }
  private cleanInput(value: unknown): string {
    const clean = this.options.callbacks.sanitize
    return this.clean(serializeArguments(sanitizeDeep(value, clean)))
  }
  private emit(type: string, data: Record<string, unknown>): void {
    this.options.callbacks.emit(type, data)
  }

  private ensureStarted(): void {
    if (this.started) return
    this.started = true
    this.emit(EVENT.executionStarted, { sessionID: this.cleanSessionID() })
  }

  private interruptTerminal(): void {
    if (this.terminal) return
    this.ensureStarted()
    this.terminal = true
    this.emit(EVENT.interrupted, { sessionID: this.cleanSessionID(), reason: "interrupt" })
  }

  private failTerminal(message: string): void {
    if (this.terminal) return
    this.failed = true
    this.terminal = true
    this.emit(EVENT.executionFailed, {
      sessionID: this.cleanSessionID(),
      message: this.clean(message),
      retryable: false,
    })
  }

  private settlePreAcceptance(message: string, code: BackendErrorCode): void {
    if (this.terminal) return
    const clean = this.clean(message)
    if (this.interruptedFlag) this.interruptTerminal()
    else if (this.started) this.failTerminal(clean)
    else this.terminal = true
    this.options.callbacks.onPreError(clean, code)
  }

  private runningPart(callID: string, entry: ToolRunState): ToolPart {
    const id = this.clean(callID)
    return {
      type: "tool",
      id,
      callID: id,
      name: entry.name,
      status: "running",
      input: entry.input,
      startedAt: entry.startedAt,
    }
  }

  onFrame(frame: HansFrame): boolean {
    if (this.terminal) return false
    const type = typeof frame.type === "string" ? frame.type : ""
    switch (type) {
      case "user": {
        this.ensureStarted()
        const message = asRecord(frame.message)
        const id = message ? idText(message.id) : undefined
        if (id) this.adoptCommand(id)
        return true
      }
      case "assistant":
        this.ensureStarted()
        this.onAssistant(frame)
        return true
      case "tool_call":
        this.ensureStarted()
        this.onToolCall(frame)
        return true
      case "tool_result":
        this.ensureStarted()
        this.onToolResult(frame)
        return true
      case "subagent":
        this.ensureStarted()
        this.onSubagent(frame)
        return true
      case "ui":
      case "step":
      case "goal":
        // Typed UI blocks are a v1 limitation; the transcript keeps a text fallback.
        this.ensureStarted()
        return true
      case "note": {
        this.ensureStarted()
        // Slash command streams have no `user` frame; adopt the first note's
        // stored message id instead.
        if (this.options.slash && !this.accepted) {
          const message = asRecord(frame.message)
          const id = message ? idText(message.id) : undefined
          if (id) this.adoptCommand(id)
        }
        return true
      }
      case "error":
        return this.onError(frame)
      case "done":
        this.ensureStarted()
        this.finish()
        return false
      default:
        return true
    }
  }

  private onAssistant(frame: HansFrame): void {
    const message = asRecord(frame.message)
    if (!message) return
    const rawId = idText(message.id)
    if (!rawId) return
    const id = this.clean(rawId)
    this.lastAssistant = id
    const content = this.clean(typeof message.content === "string" ? message.content : "")
    if (content.length > 0) {
      this.emit(EVENT.textDelta, {
        sessionID: this.cleanSessionID(),
        messageID: id,
        partID: this.clean(textPartID(rawId, "text", 0)),
        delta: content,
      })
    }
    const calls = Array.isArray(message.tool_calls)
      ? message.tool_calls
      : Array.isArray(message.toolCalls)
        ? message.toolCalls
        : []
    calls.forEach((rawCall, index) => {
      const call = asRecord(rawCall)
      const rawCallID = (call ? idText(call.id) : undefined) ?? `call_${rawId}_${index}`
      const rawName = toolName(call?.name, "tool")
      const entry: ToolRunState = {
        name: this.clean(rawName),
        input: this.cleanInput(call?.arguments),
        startedAt: this.options.callbacks.now(),
        messageID: id,
      }
      this.tools.set(rawCallID, entry)
      if (entry.name === "task") this.pendingTask = rawCallID
      this.emit(EVENT.toolUpdated, {
        sessionID: this.cleanSessionID(),
        messageID: id,
        part: this.runningPart(rawCallID, entry),
      })
    })
  }

  private onToolCall(frame: HansFrame): void {
    const rawCallID = idText(frame.id)
    if (!rawCallID) return
    const existing = this.tools.get(rawCallID)
    const rawName = toolName(frame.name, existing?.name ?? "tool")
    const name = this.clean(rawName)
    const input =
      "arguments" in frame
        ? this.cleanInput(frame.arguments)
        : (existing?.input ?? "")
    const entry: ToolRunState = {
      name,
      input,
      startedAt: existing?.startedAt ?? this.options.callbacks.now(),
      messageID: existing?.messageID ?? this.lastAssistant ?? "",
    }
    this.tools.set(rawCallID, entry)
    if (name === "task") this.pendingTask = rawCallID
    this.emit(EVENT.toolUpdated, {
      sessionID: this.cleanSessionID(),
      messageID: entry.messageID,
      part: this.runningPart(rawCallID, entry),
    })
  }

  private onToolResult(frame: HansFrame): void {
    const rawCallID = idText(frame.id)
    if (!rawCallID) return
    const tracked = this.tools.get(rawCallID)
    const ok = frame.ok === true
    const output = this.clean(typeof frame.output === "string" ? frame.output : "")
    const rawName = toolName(frame.name, tracked?.name ?? "tool")
    const callID = this.clean(rawCallID)
    const part: ToolPart = {
      type: "tool",
      id: callID,
      callID,
      name: this.clean(rawName),
      status: ok ? "success" : "error",
      endedAt: this.options.callbacks.now(),
    }
    if (tracked) {
      part.startedAt = tracked.startedAt
      if (tracked.input.length > 0) part.input = tracked.input
    }
    if (ok) part.output = output
    else part.error = output
    this.emit(EVENT.toolUpdated, {
      sessionID: this.cleanSessionID(),
      messageID: tracked?.messageID ?? this.lastAssistant ?? "",
      part,
    })
    if (this.pendingTask === rawCallID) this.pendingTask = undefined
    this.tools.delete(rawCallID)
  }

  private onSubagent(frame: HansFrame): void {
    const action = typeof frame.action === "string" ? frame.action : ""
    const subSession = typeof frame.sessionId === "string" ? frame.sessionId : ""
    const pendingID = this.pendingTask
    const tracked = pendingID ? this.tools.get(pendingID) : undefined
    if (pendingID && tracked) {
      const id = this.clean(pendingID)
      const part: ToolPart = {
        type: "tool",
        id,
        callID: id,
        name: tracked.name.length > 0 ? tracked.name : "task",
        status: "running",
        startedAt: tracked.startedAt,
      }
      if (tracked.input.length > 0) part.input = tracked.input
      if (action === "finish") {
        const ok = frame.ok === true
        part.status = ok ? "success" : "error"
        part.endedAt = this.options.callbacks.now()
        if (!ok) part.error = this.clean(`Subagent ${subSession || "task"} failed`)
      }
      this.emit(EVENT.toolUpdated, {
        sessionID: this.cleanSessionID(),
        messageID: tracked.messageID || this.lastAssistant || "",
        part,
      })
      return
    }
    const data = { sessionID: this.cleanSessionID() } as Record<string, unknown>
    const sanitize = this.options.callbacks.sanitize
    for (const [key, value] of Object.entries(frame)) {
      if (key !== "type") data[this.clean(key)] = sanitizeDeep(value, sanitize)
    }
    this.emit("session.subagent", data)
  }

  private onError(frame: HansFrame): boolean {
    const raw = typeof frame.message === "string" ? frame.message : ""
    this.reject(raw || "Hans backend run failed", "unavailable")
    return false
  }

  /** Rejects a turn whose stream failed or closed before acceptance. */
  reject(message: string, code: BackendErrorCode = "unavailable"): void {
    if (this.terminal) return
    if (this.accepted) this.fail(message)
    else this.settlePreAcceptance(message, code)
  }

  /** Handles a transport failure after acceptance without throwing. */
  fail(message: string): void {
    if (this.terminal) return
    if (this.interruptedFlag) {
      this.interruptTerminal()
      return
    }
    if (!this.started) {
      this.terminal = true
      return
    }
    this.failTerminal(message)
  }

  /** Stream end: resolves slash adoption, otherwise finishes the run once. */
  finish(): void {
    if (this.terminal) return
    if (!this.started) {
      if (this.options.slash && !this.accepted && !this.interruptedFlag) {
        this.terminal = true
        this.awaitingCommand = true
        return
      }
      if (!this.accepted) {
        this.settlePreAcceptance("Hans backend stream ended before acceptance", "unavailable")
        return
      }
    }
    if (this.interruptedFlag) {
      if (!this.accepted) {
        this.settlePreAcceptance("Hans backend stream ended before acceptance", "unavailable")
        return
      }
      this.interruptTerminal()
      return
    }
    if (!this.accepted && !this.options.slash) {
      this.settlePreAcceptance("Hans backend stream ended before acceptance", "unavailable")
      return
    }
    if (this.options.slash && !this.accepted && !this.failed) {
      this.awaitingCommand = true
    }
    this.terminal = true
    if (this.failed) return
    if (this.lastAssistant) {
      this.emit(EVENT.messageCompleted, {
        sessionID: this.cleanSessionID(),
        messageID: this.lastAssistant,
      })
    }
    this.emit(EVENT.executionSucceeded, { sessionID: this.cleanSessionID() })
  }
}
