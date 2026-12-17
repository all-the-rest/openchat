/**
 * BFF-owned pet records (#89, slice A). A pet is a per-user CSS-sprite atlas
 * uploaded to the BFF: the client supplies a name and an optional description,
 * while the atlas geometry is derived from the PNG's IHDR and stored verbatim.
 * No client-supplied width, height or version is ever trusted.
 *
 * The geometry constants here mirror the shipped renderer in
 * `apps/web/src/companion/pet-atlas.ts`; contracts is the backend-side source
 * of truth so the BFF validator does not depend on the web app.
 */
import { z } from "zod"

/** The two measured atlases; every other dimension is refused. */
export type PetAtlasVersion = 1 | 2

export const PET_ATLAS_WIDTH = 1536
export const PET_CELL_WIDTH = 192
export const PET_CELL_HEIGHT = 208
export const PET_ATLAS_COLUMNS = 8

export const PET_V1_HEIGHT = 1872
export const PET_V2_HEIGHT = 2288
export const PET_V1_ROWS = 9
export const PET_V2_ROWS = 11

export const PET_ATLAS_HEIGHTS: Record<PetAtlasVersion, number> = {
  1: PET_V1_HEIGHT,
  2: PET_V2_HEIGHT,
}

export const PET_ATLAS_ROWS: Record<PetAtlasVersion, number> = {
  1: PET_V1_ROWS,
  2: PET_V2_ROWS,
}

/** IHDR colour type 6 (truecolour with alpha) and bit depth 8: an RGBA sheet. */
export const PET_IHDR_COLOUR_TYPE = 6
export const PET_IHDR_BIT_DEPTH = 8

/** Machine-readable atlas validation result; the HTTP layer owns the message. */
export type PetAtlasValidation =
  | { ok: true; version: PetAtlasVersion }
  | { ok: false; reason: "unsupported-dimensions" }

/** Accept exactly the two measured atlases; reject everything else. */
export function validatePetAtlas(width: number, height: number): PetAtlasValidation {
  if (width !== PET_ATLAS_WIDTH) return { ok: false, reason: "unsupported-dimensions" }
  if (height === PET_V2_HEIGHT) return { ok: true, version: 2 }
  if (height === PET_V1_HEIGHT) return { ok: true, version: 1 }
  return { ok: false, reason: "unsupported-dimensions" }
}

/** Geometry derived from the sheet, never from the upload request. */
export interface PetAtlasMetadata {
  width: number
  height: number
  version: PetAtlasVersion
}

export const petAtlasSchema = z
  .object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    version: z.union([z.literal(1), z.literal(2)]),
  })
  .strict()

export interface PetRecord {
  /** Opaque BFF id; never derived from the name or the file name. */
  id: string
  name: string
  description?: string
  atlas: PetAtlasMetadata
  createdAt: string
  updatedAt: string
}

export const petCreateSchema = z
  .object({
    name: z.string().min(1).max(80),
    description: z.string().max(500).optional(),
  })
  .strict()

export type PetCreate = z.infer<typeof petCreateSchema>

export const petUpdateSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    description: z.string().max(500).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field")

export type PetUpdate = z.infer<typeof petUpdateSchema>

export interface PetListResponse {
  pets: PetRecord[]
}

export type PetCreateResponse = PetRecord
export type PetUpdateResponse = PetRecord

export interface PetDeleteResponse {
  ok: true
}
