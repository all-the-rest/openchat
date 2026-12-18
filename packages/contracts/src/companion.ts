/**
 * BFF-owned Companion records (#69). A Companion is a per-user profile pinned
 * to one long-lived session of an existing built-in agent; the host owns the
 * session, the BFF owns the record. No host API is assumed beyond the session
 * and schedule primitives already in `ChatBackend`.
 */
import { z } from "zod"

/** Built-in agent used when a Companion is created without an explicit agent. */
export const DEFAULT_COMPANION_AGENT_ID = "general"

export interface Companion {
  /** Opaque BFF id; never derived from the display name. */
  id: string
  /** Built-in agent id the long-lived session was created with. */
  agentID: string
  /** Long-lived host session id behind this Companion. */
  sessionID: string
  displayName: string
  petID?: string
  /**
   * Owner-chosen nickname of this Companion's pet (#89). Optional and separate
   * from `displayName`, which names the Companion itself and the session.
   */
  petNickname?: string
  /** BFF-held prompt text; injection into the host is a later wave. */
  systemPrompt?: string
  /** Schedule ids paused by a freeze, so unfreeze resumes exactly those. */
  frozenScheduleIDs?: string[]
  createdAt: string
  updatedAt: string
}

export const companionCreateSchema = z
  .object({
    displayName: z.string().min(1).max(80),
    agentID: z.string().min(1).max(64).optional(),
    petID: z.string().min(1).max(64).optional(),
    systemPrompt: z.string().max(8000).optional(),
  })
  .strict()

export type CompanionCreate = z.infer<typeof companionCreateSchema>

export const companionUpdateSchema = z
  .object({
    displayName: z.string().min(1).max(80).optional(),
    petID: z.string().min(1).max(64).optional(),
    // Empty clears the nickname; the pet itself stays selected.
    petNickname: z.string().max(80).optional(),
    systemPrompt: z.string().max(8000).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field")

export type CompanionUpdate = z.infer<typeof companionUpdateSchema>

export interface CompanionListResponse {
  companions: Companion[]
}
