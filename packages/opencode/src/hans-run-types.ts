import type { ToolPart } from "@openchat/contracts"
import type { ToolRunState } from "./hans-subagent"
import type { BackendErrorCode } from "./errors"
export interface HansRunCallbacks {
  emit(type: string, data: Record<string, unknown>): void
  now(): number
  sanitize(text: string): string
  sanitizeStream(text: string): string
  splitStream(text: string): { emit: string; rest: string }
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

export function runningToolPart(id: string, entry: ToolRunState): ToolPart {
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
