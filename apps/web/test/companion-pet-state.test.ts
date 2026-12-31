import type { PetRecord } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import {
  PRESET_PET_ID,
  companionPetState,
  sheetForPet,
  spriteVersionForPet,
  type PetSignals,
} from "../src/companion/pet-state"

function pet(id: string, version: 1 | 2 = 2): PetRecord {
  return {
    id,
    name: id,
    atlas: { width: 1536, height: version === 2 ? 2288 : 1872, version },
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }
}

describe("companionPetState", () => {
  it("waits only for the live pause signal", () => {
    expect(companionPetState({ paused: true })).toBe("waiting")
  })

  it("rests when no signal or a known false pause is present", () => {
    expect(companionPetState()).toBe("idle")
    expect(companionPetState({ paused: false })).toBe("idle")
  })

  it("waits for pending input even when the session is not paused", () => {
    expect(companionPetState({ waitingForInput: true })).toBe("waiting")
    expect(companionPetState({ paused: false, waitingForInput: true })).toBe("waiting")
    expect(companionPetState({ paused: true, waitingForInput: true })).toBe("waiting")
  })

  it("stays idle for unknown signals until they are wired into a component", () => {
    const unknown = {
      streaming: true,
      running: true,
      pendingPermissions: 2,
      succeeded: true,
      mood: "happy",
    } as unknown as PetSignals
    expect(companionPetState(unknown)).toBe("idle")
  })
})

describe("sheetForPet", () => {
  it("falls back to the shipped cat for an unset or preset id", () => {
    expect(sheetForPet(undefined, [pet("pet_1")])).toBe("/pets/cat-spritesheet.png")
    expect(sheetForPet(PRESET_PET_ID, [pet("pet_1")])).toBe("/pets/cat-spritesheet.png")
  })

  it("resolves an owned pet through the BFF sheet URL", () => {
    expect(sheetForPet("pet_1", [pet("pet_1")])).toBe("/api/pets/pet_1/sheet")
  })

  it("never requests an unknown or another account's id", () => {
    // The BFF list holds only this owner's pets, so a foreign id is absent here
    // and the shipped preset renders instead of a leaking request.
    expect(sheetForPet("pet_other", [pet("pet_1")])).toBe("/pets/cat-spritesheet.png")
    expect(sheetForPet("pet_1", [])).toBe("/pets/cat-spritesheet.png")
  })
})

describe("spriteVersionForPet", () => {
  it("reports the resolved pet's atlas version", () => {
    expect(spriteVersionForPet("pet_v1", [pet("pet_v1", 1)])).toBe(1)
    expect(spriteVersionForPet("pet_v2", [pet("pet_v2", 2)])).toBe(2)
  })

  it("renders the preset as v2 for unset, preset and missing ids", () => {
    expect(spriteVersionForPet(undefined, [pet("pet_v1", 1)])).toBe(2)
    expect(spriteVersionForPet(PRESET_PET_ID, [pet("pet_v1", 1)])).toBe(2)
    expect(spriteVersionForPet("missing", [pet("pet_v1", 1)])).toBe(2)
  })
})
