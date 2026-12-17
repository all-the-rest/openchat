import { describe, expect, it } from "vitest"
import { companionPetState, type PetSignals } from "../src/companion/pet-state"

describe("companionPetState", () => {
  it("waits only for the live pause signal", () => {
    expect(companionPetState({ paused: true })).toBe("waiting")
  })

  it("rests when no signal or a known false pause is present", () => {
    expect(companionPetState()).toBe("idle")
    expect(companionPetState({ paused: false })).toBe("idle")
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
