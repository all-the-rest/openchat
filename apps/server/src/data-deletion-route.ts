/**
 * Delete-all-data route (#109). Owner-only behind the shared auth guard, with
 * an exact type-to-confirm token in the body. Every area is attempted in the
 * documented order even when one fails, so the answer can report exactly what
 * was removed and which areas still need attention (HTTP 207). No id, path,
 * prompt, fact or subscription key is ever echoed or logged.
 */
import type { Hono } from "hono"
import {
  deleteAllDataRequestSchema,
  emptyDeleteAllDataDeleted,
  type DeleteAllDataArea,
  type DeleteAllDataResponse,
} from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { ArtifactStore } from "./artifacts-store"
import type { ChatFilesStore } from "./chat-files-store"
import type { CompanionStore } from "./companion-store"
import type { EnvConfig } from "./env"
import type { PetsStore } from "./pets-store"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { clientAddress } from "./middleware"
import type { createMemoryStore } from "./memory-store"
import type { PushStore } from "./push-store"
import type { FixedWindowThrottle } from "./throttle"

/** Per-address budget for this destructive action: two accepted attempts/60 s. */
export const DATA_DELETE_LIMIT = 2
export const DATA_DELETE_WINDOW_MS = 60_000

/** Fixed log line; it carries no user content, counts, ids or paths. */
export const DELETE_ALL_DATA_AUDIT_LINE = "delete-all-data completed"

type MemoryStore = ReturnType<typeof createMemoryStore>

export interface DataDeletionRouteDeps {
  config: EnvConfig
  backend: ChatBackend
  memory: MemoryStore
  artifacts: ArtifactStore
  chatFiles: ChatFilesStore
  push: PushStore
  companions: CompanionStore
  /** BFF pet records and their sheet files, keyed by the same principal. */
  pets: PetsStore
  /** Drops server-owned turn state for a session that no longer exists. */
  forget: (sessionID: string) => void
  /** Private attention metadata is cleared with the caller's sessions. */
  clearAttention?: (principal: string) => void
  clearProjectPresets?: (principal: string) => void
  /** Destructive-action throttle; injected by tests with a clock. */
  throttle: FixedWindowThrottle
  /**
   * Session-mode principal merge (#94). When the caller is the merge target,
   * delete-all also clears every legacy login key it inherited; other accounts
   * must not destroy that rollback copy. In Basic mode the caller is one of the
   * legacy principals, so the target's copies are cleared too.
   */
  principalMerge?: { target: string; legacy: string[] }
  ownerPrincipal?: string
  warn?: (message: string) => void
}

function isMissing(error: unknown): boolean {
  return error instanceof BackendError && error.code === "not_found"
}

/**
 * Clears one principal, and the rest of the same human's keys when there are
 * any: in session mode only the merge target may clear its legacy keys, in
 * Basic mode the caller is one of the legacy keys and the target's copies go
 * too. Every key of the family is cleared, including other legacy identities
 * from an earlier `OPENCHAT_USER`, so a rename never strands rows. Rows are
 * snapshotted before a clear, so a merged row that exists under several keys
 * is reported once.
 */
function clearMerged<T>(
  user: string,
  merge: { target: string; legacy: string[] } | undefined,
  rows: (principal: string) => T[],
  key: (row: T) => string,
  clear: (principal: string) => number,
): number {
  if (!merge) return clear(user)
  const family = [merge.target, ...merge.legacy]
  if (!family.includes(user)) return clear(user)
  const known = new Set<string>()
  let removed = 0
  for (const principal of new Set(family)) {
    for (const row of rows(principal)) {
      const id = key(row)
      if (known.has(id)) continue
      known.add(id)
      removed += 1
    }
    clear(principal)
  }
  return removed
}

export function registerDataDeletionRoutes(
  app: Hono<AppEnv>,
  deps: DataDeletionRouteDeps,
): void {
  const {
    config, backend, memory, artifacts, chatFiles, push, companions, pets, forget, throttle,
    principalMerge, warn,
  } = deps

  app.post("/api/data/delete", async (c) => {
    const user = c.get("user")
    if (!user) return jsonError(c, 401, "unauthorized", "Authentication required")

    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    // The strict schema rejects a wrong token, an extra field and a non-object
    // body alike; a refused request deletes nothing and consumes no budget.
    const parsed = deleteAllDataRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }

    const address = clientAddress(c, config.TRUST_PROXY)
    const limited = throttle.check(address)
    if (limited.limited) {
      c.header("Retry-After", String(limited.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many deletion attempts")
    }
    throttle.record(address)

    const deleted = emptyDeleteAllDataDeleted()
    const failed = new Set<DeleteAllDataArea>()
    const fail = (area: DeleteAllDataArea): void => { failed.add(area) }
    const skipped: DeleteAllDataArea[] = []
    // Deployment-wide stores have no per-user attribution yet (#94, slice D
    // and F): only the super-admin may clear them, or a regular account's
    // delete-all would destroy every other account's data. Basic mode has one
    // owner credential and no account, so it keeps the full cascade.
    const account = c.get("account")
    const isSuperAdmin = account === undefined || account.role === "super-admin"
    // A readable host row can belong to a different principal. Never use a
    // cached owner or a readable list as authority for destructive actions.
    let ownedSessions: string[]
    try {
      if (!backend.listOwnedSessionIDs || (config.BACKEND_MODE === "hans" &&
        !config.HANS_SSO_HEADER && config.AUTH_MODE !== "basic" && user !== deps.ownerPrincipal)) {
        return jsonError(c, 503, "ownership_unavailable", "Session ownership is unavailable")
      }
      ownedSessions = await backend.listOwnedSessionIDs({ requireComplete: true })
      if (!Array.isArray(ownedSessions) || !ownedSessions.every(id => typeof id === "string" && id.length > 0)) {
        return jsonError(c, 503, "ownership_unavailable", "Session ownership is unavailable")
      }
    } catch {
      return jsonError(c, 503, "ownership_unavailable", "Session ownership is unavailable")
    }
    const confirmedDeleted: string[] = []

    // 1. Only authoritative owned sessions are eligible. Schedule errors
    // remain partial failures; a refused session deletion cannot authorize
    // deleting its local files or revoking its shares.
    for (const id of new Set(ownedSessions)) {
      try {
        const schedules = await backend.listSchedules(id)
        for (const schedule of schedules) {
          if (schedule.sessionID !== id) continue
          try {
            await backend.deleteSchedule(schedule.id)
            deleted.schedules += 1
          } catch (error) {
            if (!isMissing(error)) fail("schedules")
          }
        }
      } catch (error) {
        if (!isMissing(error)) fail("schedules")
      }
      try {
        await backend.deleteSession(id)
        deleted.sessions += 1
        confirmedDeleted.push(id)
        forget(id)
      } catch {
        // A host may intentionally report a foreign session as not found.
        fail("sessions")
      }
    }

    // Clear orphan attention rows too, including the same human's legacy
    // keys when this existing principal-merge policy authorizes it.
    try {
      const family = principalMerge && [principalMerge.target, ...principalMerge.legacy].includes(user)
        ? [principalMerge.target, ...principalMerge.legacy] : [user]
      for (const principal of new Set(family)) {
        deps.clearAttention?.(principal)
        deps.clearProjectPresets?.(principal)
      }
    } catch { fail("sessions") }

    // 2. BFF-owned records keyed by the authenticated principal. Companion host
    //    sessions were removed in step 1; only the records remain here. The
    //    legacy key is cleared only when this caller may destroy it (the merge
    //    target in session mode, either key in Basic mode).
    try {
      deleted.companions = clearMerged(
        user,
        principalMerge,
        (principal) => companions.list(principal),
        (row) => row.id,
        (principal) => companions.clearUser(principal),
      )
    } catch {
      fail("companions")
    }

    // 2b. Pet records and their sheet files live under the same principal.
    try {
      deleted.pets = clearMerged(
        user,
        principalMerge,
        (principal) => pets.list(principal),
        (row) => row.id,
        (principal) => pets.clearUser(principal),
      )
    } catch {
      fail("pets")
    }

    // 3. A regular account removes only confirmed deleted session files.
    // The existing explicitly authorized super-admin global wipe is allowed
    // only when every intended host deletion succeeded; otherwise restrict
    // the cascade to the successful deletions, leaving failed rows intact.
    const global = isSuperAdmin && confirmedDeleted.length === new Set(ownedSessions).size
    try {
      const result = await chatFiles.deleteAll(global ? undefined : confirmedDeleted)
      deleted.chatFiles = result.removed
      if (!result.ok || (isSuperAdmin && !global)) fail("chatFiles")
    } catch {
      fail("chatFiles")
    }

    // 4. Artifacts: one whole directory is the atomic delete unit.
    if (global) {
      try {
        const result = await artifacts.deleteAll()
        deleted.artifacts = result.removed
        if (!result.ok) fail("artifacts")
      } catch {
        fail("artifacts")
      }
    } else if (isSuperAdmin) {
      fail("artifacts")
    } else {
      skipped.push("artifacts")
    }

    // 5. Memory facts, audit log and index, in that order.
    if (global) {
      try {
        memory.wipe()
        deleted.memory = true
      } catch {
        fail("memory")
      }
    } else if (isSuperAdmin) {
      fail("memory")
    } else {
      skipped.push("memory")
    }

    // 6. Push subscriptions and preferences for this principal only.
    try {
      deleted.push = clearMerged(
        user,
        principalMerge,
        (principal) => push.list(principal),
        (row) => row.endpoint,
        (principal) => push.clearUser(principal),
      )
    } catch {
      fail("push")
    }

    // Fixed line, even for a partial cascade: it reveals neither counts nor
    // which area failed and no data from any store.
    warn?.(DELETE_ALL_DATA_AUDIT_LINE)

    const partial = failed.size > 0
    c.header("Cache-Control", "no-store")
    return c.json(
      {
        ok: !partial && skipped.length === 0,
        partial,
        deleted,
        failed: [...failed],
        skipped,
      } satisfies DeleteAllDataResponse,
      partial ? 207 : 200,
    )
  })
}
