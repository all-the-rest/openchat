import type { PetRecord } from "@openchat/contracts"
import { petsApi } from "../api/pets"
import type { PetAtlasVersion, PetState } from "./pet-atlas"

/**
 * Shipped default pet sheet (#89). The preset cat is the only cleared artwork
 * and the fallback for every Companion without a resolvable stored pet.
 */
export const DEFAULT_PET_SHEET = "/pets/cat-spritesheet.png"

/**
 * The one cleared preset. It is a reserved id, not a BFF pet record: the
 * settings radio and the selection dialog offer it beside the owner's pets.
 */
export const PRESET_PET_ID = "preset:cat"

/**
 * Only the signals shipped components actually feed today: the session pause
 * flag read from `useSessions` and a pending approval request for the
 * Companion's session. Other states in the atlas (running, failed, one-shot
 * success) stay idle until a component supplies those signals — see
 * docs/implementation/55. Unknown fields are ignored, never guessed.
 */
export interface PetSignals {
  /** `session.paused` from the sessions list. */
  paused?: boolean
  /** A pending approval/permission request for the Companion's session. */
  waitingForInput?: boolean
}

/**
 * Pure signal → sprite mapping: pending input or a paused Companion waits,
 * everything else rests. Neither signal proves a run is in flight, so the
 * running rows are never claimed from them.
 */
export function companionPetState(signals: PetSignals = {}): PetState {
  if (signals.waitingForInput === true) return "waiting"
  return signals.paused === true ? "waiting" : "idle"
}

/** The owner's stored pet behind an id, or undefined for unset/preset/unknown. */
function storedPet(petID: string | undefined, pets: readonly PetRecord[]): PetRecord | undefined {
  if (!petID || petID === PRESET_PET_ID) return undefined
  return pets.find((pet) => pet.id === petID)
}

/**
 * Sheet URL for a Companion's `petID`, resolved through the owner's pets.
 *
 * Unset, the preset, an unknown id and another account's id all fall back to
 * the shipped cat: the BFF list only ever holds this owner's pets, so a foreign
 * id is simply absent here and its sheet is never requested.
 */
export function sheetForPet(petID: string | undefined, pets: readonly PetRecord[]): string {
  const pet = storedPet(petID, pets)
  return pet ? petsApi.petSheetUrl(pet.id) : DEFAULT_PET_SHEET
}

/**
 * Atlas version of the resolved pet; v1 sheets have no look rows, so rendering
 * them as v2 would scale the background to the wrong height. The preset is v2.
 */
export function spriteVersionForPet(
  petID: string | undefined,
  pets: readonly PetRecord[],
): PetAtlasVersion {
  return storedPet(petID, pets)?.atlas.version ?? 2
}
