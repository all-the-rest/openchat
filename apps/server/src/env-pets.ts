/**
 * Pet storage caps (#89, slice A). Kept out of `env.ts` so the loader stays
 * within the file-length budget; warnings name variables and fixed bounds
 * only, never a supplied value.
 */
import { readNumber, type EnvSource } from "./env-parse"

export interface PetsEnv {
  /** Maximum number of stored pets per authenticated user. */
  PETS_MAX_PER_USER: number
  /** Maximum bytes for one uploaded sheet. */
  PETS_MAX_SHEET_BYTES: number
  /** Maximum summed sheet bytes per authenticated user. */
  PETS_MAX_BYTES_PER_USER: number
}

const DEFAULT_MAX_PER_USER = 20
const DEFAULT_MAX_SHEET_BYTES = 8 * 1024 * 1024
const DEFAULT_MAX_BYTES_PER_USER = 64 * 1024 * 1024

const MIN_PER_USER = 1
const MAX_PER_USER = 1000
const MIN_SHEET_BYTES = 1024
const MAX_SHEET_BYTES = 64 * 1024 * 1024
const MIN_BYTES_PER_USER = 64 * 1024
const MAX_BYTES_PER_USER = 1024 * 1024 * 1024

/** Also the pre-auth body ceiling for `POST /api/pets`. */
export const PET_SHEET_BYTES_CEILING = MAX_SHEET_BYTES

function clamp(
  value: number,
  min: number,
  max: number,
  key: string,
  warn: (message: string) => void,
): number {
  if (value < min) {
    warn(`${key} is below the ${min} floor; using the floor`)
    return min
  }
  if (value > max) {
    warn(`${key} is above the ${max} ceiling; using the ceiling`)
    return max
  }
  return value
}

export function loadPetsEnv(
  source: EnvSource,
  warn: (message: string) => void,
): PetsEnv {
  const maxPerUser = clamp(
    readNumber(source, "PETS_MAX_PER_USER", DEFAULT_MAX_PER_USER, warn),
    MIN_PER_USER,
    MAX_PER_USER,
    "PETS_MAX_PER_USER",
    warn,
  )
  const maxSheetBytes = clamp(
    readNumber(source, "PETS_MAX_SHEET_BYTES", DEFAULT_MAX_SHEET_BYTES, warn),
    MIN_SHEET_BYTES,
    MAX_SHEET_BYTES,
    "PETS_MAX_SHEET_BYTES",
    warn,
  )
  const maxBytesPerUser = clamp(
    readNumber(source, "PETS_MAX_BYTES_PER_USER", DEFAULT_MAX_BYTES_PER_USER, warn),
    MIN_BYTES_PER_USER,
    MAX_BYTES_PER_USER,
    "PETS_MAX_BYTES_PER_USER",
    warn,
  )
  if (maxBytesPerUser < maxSheetBytes) {
    warn("PETS_MAX_BYTES_PER_USER is below PETS_MAX_SHEET_BYTES; large sheets stay refused")
  }
  return {
    PETS_MAX_PER_USER: maxPerUser,
    PETS_MAX_SHEET_BYTES: maxSheetBytes,
    PETS_MAX_BYTES_PER_USER: maxBytesPerUser,
  }
}
