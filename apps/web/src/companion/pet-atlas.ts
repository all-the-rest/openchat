/**
 * Pet sprite atlas geometry (#89). Pure data + helpers: no React, no DOM, no
 * i18n text. The upload/selection UI in #69 owns the localized validation
 * message; this module only reports an honest machine-readable result.
 *
 * Both measured sheets share one grid: 8 columns of 192×208 cells. v2 has 11
 * rows (9 states + 2 look rows); v1 has only the 9 state rows.
 */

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

export const PET_STATES = [
  "idle",
  "running-right",
  "running-left",
  "waving",
  "jumping",
  "failed",
  "waiting",
  "running",
  "review",
] as const

export type PetState = (typeof PET_STATES)[number]

/** Row of each state in the atlas, top to bottom. */
export const PET_STATE_ROWS: Record<PetState, number> = {
  idle: 0,
  "running-right": 1,
  "running-left": 2,
  waving: 3,
  jumping: 4,
  failed: 5,
  waiting: 6,
  running: 7,
  review: 8,
}

/** Consecutive non-empty frames from column 0; trailing cells stay unused. */
export const PET_STATE_FRAMES: Record<PetState, number> = {
  idle: 6,
  "running-right": 8,
  "running-left": 8,
  waving: 4,
  jumping: 5,
  failed: 8,
  waiting: 6,
  running: 6,
  review: 6,
}

export const PET_LOOK_DIRECTIONS = 16
export const PET_LOOK_COLUMNS = 8
export const PET_LOOK_FIRST_ROW = 9

export interface PetCell {
  row: number
  col: number
}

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

/** Wrap any integer direction into 0–15; non-finite input becomes 0 (up). */
export function normalizeLookDirection(direction: number): number {
  if (!Number.isFinite(direction)) return 0
  const integer = Math.trunc(direction)
  return (
    ((integer % PET_LOOK_DIRECTIONS) + PET_LOOK_DIRECTIONS) % PET_LOOK_DIRECTIONS
  )
}

/**
 * Look cell for a 22.5° clockwise step (0 = up). v1 has no look rows, so every
 * direction falls back to the static first idle frame.
 */
export function lookCell(direction: number, version: PetAtlasVersion): PetCell {
  if (version === 1) return { row: PET_STATE_ROWS.idle, col: 0 }
  const normalized = normalizeLookDirection(direction)
  return {
    row: PET_LOOK_FIRST_ROW + Math.floor(normalized / PET_LOOK_COLUMNS),
    col: normalized % PET_LOOK_COLUMNS,
  }
}
