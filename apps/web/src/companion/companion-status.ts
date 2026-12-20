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
  /** A pending approval/permission request for this Companion's session. */
  waitingForInput?: boolean
}

/**
 * Pending input is the most actionable state and wins over pause; a known
 * non-paused session is active; without a session answer the state is unknown.
 */
export function companionStatus(
  signals: CompanionStatusSignals = {},
): CompanionStatus | undefined {
  if (signals.waitingForInput === true) return "waiting"
  if (signals.paused === true) return "paused"
  if (signals.paused === false) return "active"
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
