import { describe, expect, it } from "vitest"
import {
  isPetCreationID,
  isPetSessionID,
  petAtlasSchema,
  petCreateSchema,
  petImportSchema,
  petUpdateSchema,
  PET_ATLAS_COLUMNS,
  PET_ATLAS_HEIGHTS,
  PET_ATLAS_WIDTH,
  PET_CELL_HEIGHT,
  PET_CELL_WIDTH,
  PET_IHDR_BIT_DEPTH,
  PET_IHDR_COLOUR_TYPE,
  PET_V1_HEIGHT,
  PET_V2_HEIGHT,
  validatePetAtlas,
} from "../src/pet"

describe("pet request schemas", () => {
  it("accepts a minimal create and explicit optional fields", () => {
    expect(petCreateSchema.safeParse({ name: "Mochi" }).success).toBe(true)
    const parsed = petCreateSchema.safeParse({
      name: "Mochi",
      description: "A quiet cat.",
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) expect(parsed.data).toEqual({ name: "Mochi", description: "A quiet cat." })
  })

  it("accepts boundary name and description lengths", () => {
    expect(petCreateSchema.safeParse({ name: "x".repeat(80) }).success).toBe(true)
    expect(petCreateSchema.safeParse({ name: "M", description: "y".repeat(500) }).success).toBe(true)
  })

  it("rejects out-of-bounds and non-string fields", () => {
    for (const body of [
      {},
      { name: "" },
      { name: "x".repeat(81) },
      { name: "Mochi", description: "y".repeat(501) },
      { name: 42 },
      { name: "Mochi", description: null },
      [],
      null,
    ]) {
      expect(petCreateSchema.safeParse(body).success).toBe(false)
    }
  })

  it("rejects unknown keys, including any client-supplied atlas or id", () => {
    for (const body of [
      { name: "Mochi", atlas: { width: 1536, height: 2288, version: 2 } },
      { name: "Mochi", id: "made-up" },
      { name: "Mochi", createdAt: "now" },
    ]) {
      expect(petCreateSchema.safeParse(body).success).toBe(false)
    }
  })

  it("requires at least one update field and rejects unknown fields", () => {
    expect(petUpdateSchema.safeParse({ name: "New" }).success).toBe(true)
    expect(petUpdateSchema.safeParse({ description: "" }).success).toBe(true)
    expect(petUpdateSchema.safeParse({ name: "New", description: "Text" }).success).toBe(true)
    for (const body of [{}, { atlas: {} }, { name: "New", id: "other" }, { name: "" }]) {
      expect(petUpdateSchema.safeParse(body).success).toBe(false)
    }
  })

  it("validates the import request strictly", () => {
    expect(petImportSchema.safeParse({ creationID: "abc-1", name: "Mochi" }).success).toBe(true)
    expect(
      petImportSchema.safeParse({
        creationID: "abc-1",
        name: "Mochi",
        description: "A cat.",
      }).success,
    ).toBe(true)
    for (const body of [
      {},
      { creationID: "abc", name: "" },
      { creationID: "../pets", name: "Mochi" },
      { creationID: "x".repeat(65), name: "Mochi" },
      { creationID: "abc", name: "Mochi", sessionID: "ses_claimed" },
      { creationID: "abc", name: "Mochi", atlas: { width: 1536, height: 2288, version: 2 } },
    ]) {
      expect(petImportSchema.safeParse(body).success).toBe(false)
    }
  })
})

describe("pet creation ids", () => {
  it("accepts bounded path-safe tokens only", () => {
    for (const value of ["ses_1", "abc-DEF_9", "a"]) expect(isPetSessionID(value)).toBe(true)
    for (const value of ["", "a/b", "../x", "a b", "x".repeat(129), 42, null, undefined]) {
      expect(isPetSessionID(value)).toBe(false)
    }
    expect(isPetCreationID("3f0c9a1e-2b4d-4c5e-8f6a-7b8c9d0e1f2a")).toBe(true)
    for (const value of ["", "../x", "a/b", "x".repeat(65), 7]) {
      expect(isPetCreationID(value)).toBe(false)
    }
  })
})

describe("pet atlas contract", () => {
  it("pins both measured sheet geometries", () => {
    expect(PET_ATLAS_WIDTH).toBe(1536)
    expect(PET_V2_HEIGHT).toBe(2288)
    expect(PET_V1_HEIGHT).toBe(1872)
    expect(PET_ATLAS_HEIGHTS).toEqual({ 1: 1872, 2: 2288 })
    expect(PET_ATLAS_COLUMNS).toBe(8)
    expect(PET_CELL_WIDTH * PET_ATLAS_COLUMNS).toBe(PET_ATLAS_WIDTH)
    expect(PET_CELL_HEIGHT * 11).toBe(PET_V2_HEIGHT)
    expect(PET_CELL_HEIGHT * 9).toBe(PET_V1_HEIGHT)
  })

  it("requires an RGBA PNG with 8-bit channels", () => {
    expect(PET_IHDR_COLOUR_TYPE).toBe(6)
    expect(PET_IHDR_BIT_DEPTH).toBe(8)
  })

  it("accepts exactly the two valid dimensions and reports the version", () => {
    expect(validatePetAtlas(1536, 2288)).toEqual({ ok: true, version: 2 })
    expect(validatePetAtlas(1536, 1872)).toEqual({ ok: true, version: 1 })
  })

  it("rejects every other dimension", () => {
    for (const [width, height] of [
      [1535, 2288], [1536, 2287], [1536, 0], [3072, 2288], [1536, 2080],
    ] as Array<[number, number]>) {
      expect(validatePetAtlas(width, height)).toEqual({
        ok: false,
        reason: "unsupported-dimensions",
      })
    }
  })

  it("validates derived atlas metadata strictly", () => {
    expect(petAtlasSchema.safeParse({ width: 1536, height: 2288, version: 2 }).success).toBe(true)
    expect(petAtlasSchema.safeParse({ width: 1536, height: 1872, version: 1 }).success).toBe(true)
    for (const value of [
      { width: 1536, height: 2288, version: 3 },
      { width: 1536, height: 2288, version: 2, source: "client" },
      { width: "1536", height: 2288, version: 2 },
    ]) {
      expect(petAtlasSchema.safeParse(value).success).toBe(false)
    }
  })
})
