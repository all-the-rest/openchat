import { z } from "zod"
import type { SessionHandoff } from "./policy"

/**
 * One outstanding tool approval. `tool` is the host's action name (in practice
 * the tool asking), `action` is the human-readable description of the request.
 */
export interface PermissionRequest {
  id: string
  sessionID: string
  tool: string
  action: string
  resources: string[]
  /**
   * Host-reported timestamps in epoch milliseconds (#110). Omitted when the
   * host does not report them; never inferred from any other field.
   */
  createdAt?: number
  expiresAt?: number
}

/** The UI decision; the live adapter maps `deny` to the host's `reject`. */
export type PermissionDecision = "once" | "always" | "deny"

export interface PermissionsResponse {
  requests: PermissionRequest[]
}

/** The three decisions the permission card can send to the BFF. */
export const permissionReplyRequestSchema = z.object({
  decision: z.enum(["once", "always", "deny"]),
})

/**
 * One pending request of the cross-session approval queue (#73): the
 * per-session request plus the owning chat's title, added by the BFF
 * aggregation. No rule citation exists in the per-session contract, so none
 * is invented here; the optional host-reported timestamps are inherited,
 * never inferred (#110).
 */
export interface PendingPermissionRequest extends PermissionRequest {
  sessionTitle: string
}

/** One pending handoff of the queue, with its owning chat's title. */
export interface PendingHandoff extends SessionHandoff {
  sessionTitle: string
}

/**
 * Answer of `GET /api/permissions`: the bounded cross-session aggregation
 * over the most recently updated chats (BFF concurrency 4 workers, each
 * reading one chat's permissions+handoffs pair in parallel — up to 8 host
 * calls in flight — under an overall 8 s budget whose clock starts at
 * entry including the session-list call; if that call itself outlasts
 * the budget the answer still waits for it to settle (host-bounded),
 * with no reads after the deadline and nothing falsely counted).
 *
 * `sessionsChecked` counts only chats whose permissions read succeeded;
 * `sessionsFailed` counts chats inside the cap whose read failed or did
 * not finish within the budget, so a partial failure is visible to the UI
 * instead of masquerading as an empty queue. `truncated` says the session
 * cap hid older chats beyond the checked set.
 *
 * `handoffsSupported` is false only when every completed handoff read
 * answered `unsupported` and none failed transiently (the live host); any
 * success — or any transient failure, where support is simply unknown —
 * keeps it true, and the partial-failure notice covers the uncertainty.
 */
export interface PendingApprovalsResponse {
  requests: PendingPermissionRequest[]
  handoffs: PendingHandoff[]
  sessionsChecked: number
  sessionsFailed: number
  truncated: boolean
  handoffsSupported: boolean
}
