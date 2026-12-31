import { describe, expect, it } from "vitest"
import {
  PET_ATLAS_COLUMNS,
  PET_ATLAS_HEIGHTS,
  PET_ATLAS_ROWS,
  PET_ATLAS_WIDTH,
  PET_CELL_HEIGHT,
  PET_CELL_WIDTH,
  PET_LOOK_DIRECTIONS,
  PET_STATES,
  PET_STATE_FRAMES,
  PET_STATE_ROWS,
  PET_V1_ROWS,
  PET_V2_ROWS,
  lookCell,
  normalizeLookDirection,
  validatePetAtlas,
} from "../src/companion/pet-atlas"

describe("pet atlas geometry", () => {
  it("uses the measured 8-column 192×208 grid for both atlases", () => {
    expect(PET_ATLAS_WIDTH).toBe(1536)
    expect(PET_ATLAS_COLUMNS).toBe(8)
    expect(PET_CELL_WIDTH).toBe(192)
    expect(PET_CELL_HEIGHT).toBe(208)
    expect(PET_ATLAS_HEIGHTS).toEqual({ 1: 1872, 2: 2288 })
    expect(PET_ATLAS_ROWS).toEqual({ 1: PET_V1_ROWS, 2: PET_V2_ROWS })
    expect(PET_V1_ROWS).toBe(9)
    expect(PET_V2_ROWS).toBe(11)
  })

  it("declares the nine states in row order with their measured frame counts", () => {
    expect([...PET_STATES]).toEqual([
      "idle",
      "running-right",
      "running-left",
      "waving",
      "jumping",
      "failed",
      "waiting",
      "running",
      "review",
    ])
    expect(PET_STATE_ROWS).toEqual({
      idle: 0,
      "running-right": 1,
      "running-left": 2,
      waving: 3,
      jumping: 4,
      failed: 5,
      waiting: 6,
      running: 7,
      review: 8,
    })
    expect(PET_STATE_FRAMES).toEqual({
      idle: 6,
      "running-right": 8,
      "running-left": 8,
      waving: 4,
      jumping: 5,
      failed: 8,
      waiting: 6,
      running: 6,
      review: 6,
    })
    for (const state of PET_STATES) {
      expect(PET_STATE_ROWS[state]).toBe(PET_STATES.indexOf(state))
      expect(PET_STATE_FRAMES[state]).toBeGreaterThan(0)
      expect(PET_STATE_FRAMES[state]).toBeLessThanOrEqual(PET_ATLAS_COLUMNS)
    }
  })
})

describe("validatePetAtlas", () => {
  it("accepts only v2 and v1 dimensions", () => {
    expect(validatePetAtlas(1536, 2288)).toEqual({ ok: true, version: 2 })
    expect(validatePetAtlas(1536, 1872)).toEqual({ ok: true, version: 1 })
  })

  it("rejects every other dimension with an honest reason and no i18n text", () => {
    for (const [width, height] of [
      [1536, 2287],
      [1536, 2289],
      [1535, 2288],
      [1536, 1871],
      [1536, 1873],
      [1536, 0],
      [0, 2288],
      [-1536, -2288],
      [1536.5, 2288],
      [Number.NaN, 2288],
    ] as const) {
      expect(validatePetAtlas(width, height)).toEqual({
        ok: false,
        reason: "unsupported-dimensions",
      })
    }
  })
})

describe("look directions", () => {
  it("maps 16 clockwise steps to two rows of eight", () => {
    expect(PET_LOOK_DIRECTIONS).toBe(16)
    expect(lookCell(0, 2)).toEqual({ row: 9, col: 0 })
    expect(lookCell(1, 2)).toEqual({ row: 9, col: 1 })
    expect(lookCell(7, 2)).toEqual({ row: 9, col: 7 })
    expect(lookCell(8, 2)).toEqual({ row: 10, col: 0 })
    expect(lookCell(15, 2)).toEqual({ row: 10, col: 7 })
  })

  it("normalizes out-of-range, negative, fractional and non-finite directions", () => {
    expect(normalizeLookDirection(0)).toBe(0)
    expect(normalizeLookDirection(16)).toBe(0)
    expect(normalizeLookDirection(17)).toBe(1)
    expect(normalizeLookDirection(-1)).toBe(15)
    expect(normalizeLookDirection(-17)).toBe(15)
    expect(normalizeLookDirection(8.9)).toBe(8)
    expect(normalizeLookDirection(Number.NaN)).toBe(0)
    expect(normalizeLookDirection(Number.POSITIVE_INFINITY)).toBe(0)
    expect(lookCell(16, 2)).toEqual(lookCell(0, 2))
    expect(lookCell(-1, 2)).toEqual(lookCell(15, 2))
  })

  it("falls back to the static first idle frame for every v1 direction", () => {
    for (let direction = -16; direction < 32; direction += 1) {
      expect(lookCell(direction, 1)).toEqual({ row: PET_STATE_ROWS.idle, col: 0 })
    }
  })
})
