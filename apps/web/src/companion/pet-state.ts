import type { PetState } from "./pet-atlas"

/**
 * Shipped default pet sheet (#89). Pet upload/selection is a later wave, so
 * every Companion uses this one asset until a stored `petID` can be resolved.
 */
export const DEFAULT_PET_SHEET = "/pets/cat-spritesheet.png"

/**
 * Only the signal a shipped component actually feeds today: the session pause
 * flag read from `useSessions` by the Companion profile. Other states in the
 * atlas (running, waiting for approval, failed, one-shot success) stay idle
 * until a component supplies those signals — see docs/implementation/55.
 * Unknown fields are ignored, never guessed.
 */
export interface PetSignals {
  /** `session.paused` from the sessions list. */
  paused?: boolean
}

/** Pure signal → sprite mapping: a paused Companion waits, everything else rests. */
export function companionPetState(signals: PetSignals = {}): PetState {
  return signals.paused === true ? "waiting" : "idle"
}
