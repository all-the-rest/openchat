import { EVENT } from "@openchat/contracts"
import type { ToolPart } from "@openchat/contracts"
import type { BackendErrorCode } from "./errors"
import { textPartID } from "./part-ids"
import { HansDeltas } from "./hans-deltas"
import type { HansFrame } from "./hans-sse"
import { serializeArguments } from "./hans-normalize"
import { readHansGeneratedOutput } from "./hans-generated-output"
import { asRecord, idText } from "./hans-records"
import { sanitizeDeep } from "./hans-sanitize"
import { emitHansGateFrame } from "./hans-gate-frames"
import { emitSubagentFrame, toolName, type ToolRunState } from "./hans-subagent"
import type { HansRunOptions } from "./hans-run-types"
import { runningToolPart } from "./hans-run-types"

/**
 * Translates one Hans SSE turn into normalized event envelopes. Provider deltas (`text_delta`,
 * `reasoning_delta`) stream text as it arrives; the final `assistant` frame is still emitted
 * by Hans, so its text is suppressed for any message that already streamed text deltas.
 * `tool_args_delta` fragments accumulate per tool call and seed the final tool input when
 * the `tool_call` frame carries no arguments. Ids leaving toward the browser are sanitized
 * fail-closed while internal maps keep raw frame ids. A run ends once:
 * `executionFailed`, `interrupted`, or `messageCompleted` + `executionSucceeded`.
 */
export class HansRun {
  private started = false
  private terminal = false
  private failed = false
  private accepted = false
  private awaitingCommand = false
  private interruptedFlag = false
  private lastAssistant?: string
  private lastAssistantVisible = false
  private pendingTask?: string
  private readonly tools = new Map<string, ToolRunState>()
  private readonly deltas: HansDeltas
  private readonly options: HansRunOptions

  constructor(options: HansRunOptions) {
    this.options = options
    this.deltas = new HansDeltas({
      sanitize: (text) => this.options.callbacks.sanitize(text),
      sanitizeStream: (text) => this.options.callbacks.sanitizeStream(text),
      splitStream: (text) => this.options.callbacks.splitStream(text),
      emit: (type, data) => this.options.callbacks.emit(type, data),
      sessionID: () => this.cleanSessionID(),
    })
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
    this.deltas.flushAll()
    this.terminal = true
    this.emit(EVENT.interrupted, { sessionID: this.cleanSessionID(), reason: "interrupt" })
  }

  private failTerminal(message: string): void {
    if (this.terminal) return
    this.deltas.flushAll()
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
      case "text_delta":
      case "reasoning_delta":
      case "tool_args_delta": {
        this.ensureStarted()
        if (type === "text_delta") this.deltas.onTextDelta(frame)
        else if (type === "reasoning_delta") this.deltas.onReasoningDelta(frame)
        else this.deltas.onToolArgsDelta(frame)
        return true
      }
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
      case "permission_asked":
      case "form_asked":
      case "permission_replied":
      case "form_replied": {
        this.ensureStarted()
        emitHansGateFrame(
          frame,
          this.options.sessionID,
          (text) => this.clean(text),
          (type, data) => this.emit(type, data),
        )
        return true
      }
      case "ui":
      case "step":
      case "goal":
        // Typed UI blocks are a v1 limitation; goal is ignored on purpose (#194).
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
    this.deltas.flushMessage(rawId)
    const id = this.clean(rawId)
    this.lastAssistant = id
    const content = this.clean(typeof message.content === "string" ? message.content : "")
    // Deltas win: Hans still sends the final whole assistant frame after the
    // draft text streamed, so suppress its text for a message that streamed.
    if (content.length > 0 && !this.deltas.hasText(rawId)) {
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
    this.lastAssistantVisible = content.trim().length > 0 && calls.length === 0
    calls.forEach((rawCall, index) => {
      const call = asRecord(rawCall)
      const rawCallID = (call ? idText(call.id) : undefined) ?? `call_${rawId}_${index}`
      const rawName = toolName(call?.name, "tool")
      const hasArguments =
        call !== undefined &&
        Object.prototype.hasOwnProperty.call(call, "arguments") &&
        call.arguments !== undefined &&
        call.arguments !== null
      const accumulated = hasArguments ? undefined : this.deltas.streamedInput(rawCallID)
      const entry: ToolRunState = {
        name: this.clean(rawName),
        input: hasArguments ? this.cleanInput(call.arguments) : (accumulated ?? ""),
        startedAt: this.options.callbacks.now(),
        messageID: id,
      }
      this.deltas.dropArgs(rawCallID)
      this.tools.set(rawCallID, entry)
      if (entry.name === "task") this.pendingTask = rawCallID
      this.emit(EVENT.toolUpdated, {
        sessionID: this.cleanSessionID(),
        messageID: id,
        part: runningToolPart(this.clean(rawCallID), entry),
      })
    })
  }

  private onToolCall(frame: HansFrame): void {
    const rawCallID = idText(frame.id)
    if (!rawCallID) return
    const existing = this.tools.get(rawCallID)
    const rawName = toolName(frame.name, existing?.name ?? "tool")
    const name = this.clean(rawName)
    const hasArguments =
      "arguments" in frame && frame.arguments !== undefined && frame.arguments !== null
    const accumulated = hasArguments ? undefined : this.deltas.streamedInput(rawCallID)
    const input = hasArguments
      ? this.cleanInput(frame.arguments)
      : (existing?.input ?? accumulated ?? "")
    this.deltas.dropArgs(rawCallID)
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
      part: runningToolPart(this.clean(rawCallID), entry),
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
    if (ok) {
      part.output = output
      const row = asRecord(frame.message)
      if (row && idText(row.tool_call_id) === rawCallID && row.name === rawName) {
        const generatedOutput = readHansGeneratedOutput(row, (value) => this.clean(value))
        if (generatedOutput) part.generatedOutput = generatedOutput
      }
    } else part.error = output
    this.emit(EVENT.toolUpdated, {
      sessionID: this.cleanSessionID(),
      messageID: tracked?.messageID ?? this.lastAssistant ?? "",
      part,
    })
    if (this.pendingTask === rawCallID) this.pendingTask = undefined
    this.deltas.dropArgs(rawCallID)
    this.tools.delete(rawCallID)
  }

  private onSubagent(frame: HansFrame): void {
    emitSubagentFrame({
      frame,
      sessionID: this.options.sessionID,
      pendingID: this.pendingTask,
      tracked: this.pendingTask ? this.tools.get(this.pendingTask) : undefined,
      lastAssistant: this.lastAssistant,
      clean: (text) => this.clean(text),
      now: () => this.options.callbacks.now(),
      emit: (type, data) => this.emit(type, data),
    })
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
    this.deltas.flushAll()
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
        visibleAssistant: this.lastAssistantVisible,
      })
    }
    this.emit(EVENT.executionSucceeded, { sessionID: this.cleanSessionID() })
  }
}
