import type { MessageKey } from "../i18n"

/**
 * The helper line's three states (spec 02 Companion entry): active, paused and
 * waiting for the owner. Only states a shipped signal can prove are returned;
 * `undefined` means unknown and the line is omitted rather than guessed.
 */
export type CompanionStatus = "active" | "paused" | "waiting"

export interface CompanionStatusSignals {
  /** `session.paused` from the sessions list; undefined while it is not listed. */
  paused?: boolean
  /**
   * A pending approval/permission request for this Companion's session;
   * undefined while the approvals queue is unloaded or failed, which is
   * unknown rather than "not waiting".
   */
  waitingForInput?: boolean
}

/**
 * Pending input is the most actionable state and wins over pause; a session
 * that is known not paused and known not waiting is active. Any unknown signal
 * keeps the state unknown, so the line is omitted instead of overclaimed.
 */
export function companionStatus(
  signals: CompanionStatusSignals = {},
): CompanionStatus | undefined {
  if (signals.waitingForInput === true) return "waiting"
  if (signals.paused === true) return "paused"
  if (signals.paused === false && signals.waitingForInput === false) return "active"
  return undefined
}

/** Dot colors following the tool-card status dot pattern. */
export const COMPANION_STATUS_DOT: Record<CompanionStatus, string> = {
  active: "bg-success",
  paused: "bg-warning",
  waiting: "bg-primary motion-safe:animate-pulse",
}

export const COMPANION_STATUS_KEY: Record<CompanionStatus, MessageKey> = {
  active: "companion.status.active",
  paused: "companion.status.paused",
  waiting: "companion.status.waiting",
}
