import { EVENT } from "@openchat/contracts"
import type { ToolPart } from "@openchat/contracts"
import type { HansFrame } from "./hans-sse"
import { sanitizeDeep } from "./hans-sanitize"

export function toolName(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback
}

export interface ToolRunState {
  name: string
  input: string
  startedAt: number
  messageID: string
}

export interface SubagentFrameContext {
  frame: HansFrame
  sessionID: string
  pendingID?: string
  tracked?: ToolRunState
  lastAssistant?: string
  clean(text: string): string
  now(): number
  emit(type: string, data: Record<string, unknown>): void
}

/**
 * Updates the pending `task` tool part for a subagent frame, or forwards the
 * frame as the `session.subagent` extension with deep-sanitized values.
 */
export function emitSubagentFrame(context: SubagentFrameContext): void {
  const { frame, pendingID, tracked, lastAssistant, clean, now, emit } = context
  const action = typeof frame.action === "string" ? frame.action : ""
  const subSession = typeof frame.sessionId === "string" ? frame.sessionId : ""
  const sessionID = clean(context.sessionID)
  if (pendingID && tracked) {
    const id = clean(pendingID)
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
      part.endedAt = now()
      if (!ok) part.error = clean(`Subagent ${subSession || "task"} failed`)
    }
    emit(EVENT.toolUpdated, {
      sessionID,
      messageID: tracked.messageID || lastAssistant || "",
      part,
    })
    return
  }
  const data = { sessionID } as Record<string, unknown>
  const sanitize = context.clean
  for (const [key, value] of Object.entries(frame)) {
    if (key !== "type") data[clean(key)] = sanitizeDeep(value, sanitize)
  }
  emit(EVENT.sessionSubagent, data)
}
