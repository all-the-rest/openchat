/**
 * Delete-all-data contract (#109). The request is deliberately strict: a
 * single exact confirmation token, no other fields. The response reports what
 * was actually removed per area so a partial cascade is never described as a
 * complete one. Area keys are stable codes the web maps to i18n labels.
 */
import { z } from "zod"

/** The only accepted confirmation value; anything else is a 400. */
export const DELETE_ALL_DATA_CONFIRM = "DELETE"

export const deleteAllDataRequestSchema = z
  .object({ confirm: z.literal(DELETE_ALL_DATA_CONFIRM) })
  .strict()

export type DeleteAllDataRequest = z.infer<typeof deleteAllDataRequestSchema>

/** Stable area codes, in the documented deletion order. */
export const DELETE_ALL_DATA_AREAS = [
  "sessions",
  "schedules",
  "companions",
  "pets",
  "chatFiles",
  "artifacts",
  "memory",
  "push",
] as const

export type DeleteAllDataArea = (typeof DELETE_ALL_DATA_AREAS)[number]

/** Confirmed removals per area. Zero means nothing was found or removed. */
export interface DeleteAllDataDeleted {
  /** Host sessions deleted (Companion sessions included). */
  sessions: number
  /** Schedules deleted explicitly before their session went away. */
  schedules: number
  /** Artifact directories fully removed. */
  artifacts: number
  /** Chat working-file directories (and their indexes) removed. */
  chatFiles: number
  /** Facts, audit log and index were wiped. */
  memory: boolean
  /** Push subscriptions removed; the owner's preferences were cleared too. */
  push: number
  /** BFF Companion records removed; their sessions were deleted above. */
  companions: number
  /** BFF pet records removed; their sheet files were deleted with them. */
  pets: number
}

export function emptyDeleteAllDataDeleted(): DeleteAllDataDeleted {
  return {
    sessions: 0,
    schedules: 0,
    artifacts: 0,
    chatFiles: 0,
    memory: false,
    push: 0,
    companions: 0,
    pets: 0,
  }
}

export interface DeleteAllDataResponse {
  /** True only when every area completed and none was skipped. */
  ok: boolean
  /** True when at least one area failed (HTTP 207). */
  partial: boolean
  deleted: DeleteAllDataDeleted
  /** Area codes that did not complete. Empty on a full success. */
  failed: DeleteAllDataArea[]
  /**
   * Deployment-wide areas left for the administrator (#94): a regular account
   * cannot yet attribute them to one user, so its delete-all never clears
   * another user's data. Empty for a super-admin or in Basic mode.
   */
  skipped: DeleteAllDataArea[]
}
