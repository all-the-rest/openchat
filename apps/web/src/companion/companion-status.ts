import type { MessageKey } from "../i18n"

/**
 * The helper line's three states (spec 02 Companion entry): active, paused and
 * waiting for the owner. Only states a shipped signal can prove are returned;
 * `undefined` means unknown and the line is omitted rather than guessed.
 */
export type CompanionStatus = "active" | "paused" | "waiting"

/**
 * Exact host helper-line height in points: `styles.css` sets `--text-xs` to
 * 0.8125rem (13 px) and `--text-xs--line-height` to 1.0625rem (17 px), so the
 * single-line `text-xs` status span is 17 px = 17 pt tall. Mirrored by `SEAT` /
 * `MIN_SEAT` / `MAX_SEAT` in `apps/web-rune/src/companion_status_line.rs`.
 */
export const COMPANION_STATUS_SEAT = 17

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
