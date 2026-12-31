import { z } from "zod"
import type { CapabilityCommit } from "./capabilities"

import type { TokenUsage } from "./compaction"

/**
 * Token counts the host reported for one chat. Only fields the host actually
 * sent are present; the UI must show "not reported" rather than a zero it
 * invented. `cached` is the provider's cache read, which some hosts omit.
 */
export interface UsageReport {
  input: number
  output: number
  cached?: number
}

export interface SessionInfo {
  /** Owner create response only: committed native capability selection. */
  capabilities?: CapabilityCommit
  id: string
  title: string
  directory: string
  created: number
  updated: number
  /** Parent chat of a subagent session; absent for a normal chat. */
  parentID?: string
  /**
   * Chat this session was branched from. A fork is not a subagent chat, so it
   * carries this instead of `parentID`; the UI links back to it explicitly.
   */
  branchOf?: string
  /** Message the branch was forked before; present together with `branchOf`. */
  branchBefore?: string
  /**
   * Pinned chats sort into the sidebar's Pinned section. Hosts without a pin
   * concept report `false`; adapters must default it rather than omit it.
   */
  pinned: boolean
  /** Archived chats are hidden from the active lists. Defaults to `false`. */
  archived: boolean
  /**
   * Paused chats refuse new turns until resumed. Hosts without a pause
   * concept report `false`; adapters must default it rather than omit it.
   */
  paused: boolean
  /** Absent until the host reports a run; zero-token reports are omitted. */
  usage?: TokenUsage
}

/** BFF-owned attention metadata, deliberately separate from host timestamps. */
export interface SessionAttention {
  generation: string
  revision: number
  assistantRevision: number
  readRevision: number
  manualUnread: boolean
  unread: boolean
}

export const sessionAttentionRequestSchema = z.object({
  action: z.enum(["read", "unread"]),
  generation: z.string().min(1).max(64),
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict()

export type SessionAttentionRequest = z.infer<typeof sessionAttentionRequestSchema>

export const forkSessionRequestSchema = z.object({
  /** User message the new branch ends before. */
  messageID: z.string().min(1).max(200),
})

export const renameSessionRequestSchema = z.object({
  /** Trimmed by the route; the host stores the title as given. */
  title: z.string().trim().min(1).max(120),
})

/**
 * Partial pin/archive update of one chat. At least one flag must be present;
 * absent flags keep their current host value.
 */
export const setSessionFlagsRequestSchema = z
  .object({
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => value.pinned !== undefined || value.archived !== undefined, {
    message: "Provide at least one of pinned or archived",
  })

export type SetSessionFlagsRequest = z.infer<typeof setSessionFlagsRequestSchema>
