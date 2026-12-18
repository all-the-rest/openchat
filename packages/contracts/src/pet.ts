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

/**
 * Host session ids are opaque to the BFF but become a persisted record field
 * and a hashed path component, so they are bounded path-safe tokens.
 */
export const PET_SESSION_ID_MAX_LENGTH = 128
const PET_SESSION_ID = /^[A-Za-z0-9_-]+$/

export function isPetSessionID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= PET_SESSION_ID_MAX_LENGTH &&
    PET_SESSION_ID.test(value)
  )
}

/** BFF-generated directory id for one pet-creation session. */
export const PET_CREATION_ID_MAX_LENGTH = 64
const PET_CREATION_ID = /^[A-Za-z0-9_-]+$/

export function isPetCreationID(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= PET_CREATION_ID_MAX_LENGTH &&
    PET_CREATION_ID.test(value)
  )
}

export interface PetRecord {
  /** Opaque BFF id; never derived from the name or the file name. */
  id: string
  name: string
  description?: string
  atlas: PetAtlasMetadata
  /**
   * The pet-creation session this sheet was imported from. Set by the BFF from
   * its own creation record, never by a client; absent for plain uploads. It is
   * a historical provenance token: the session and its directory are reclaimed
   * after a successful import, so it need not resolve later.
   */
  creationSessionID?: string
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

/**
 * Import of the sheet a pet-creation session produced. The session id is not
 * part of the request: the BFF reads it from its own creation record so a
 * client can never claim an arbitrary provenance.
 */
export const petImportSchema = z
  .object({
    creationID: z
      .string()
      .min(1)
      .max(PET_CREATION_ID_MAX_LENGTH)
      .regex(PET_CREATION_ID),
    name: z.string().min(1).max(80),
    description: z.string().max(500).optional(),
  })
  .strict()

export type PetImport = z.infer<typeof petImportSchema>

export interface PetListResponse {
  pets: PetRecord[]
}

/** One started pet-creation session; both ids are opaque BFF/host tokens. */
export interface PetCreationSessionResponse {
  sessionID: string
  creationID: string
}

export interface PetCreationDeleteResponse {
  ok: true
}

export type PetCreateResponse = PetRecord
export type PetUpdateResponse = PetRecord
export type PetImportResponse = PetRecord

export interface PetDeleteResponse {
  ok: true
}
