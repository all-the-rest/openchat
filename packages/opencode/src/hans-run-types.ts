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
