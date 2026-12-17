/**
 * Companion routes (#69). Every route sits behind the shared `/api/*` auth
 * guard; the handlers also refuse a missing principal. Owner scoping is a fixed
 * 404 for another user's id — existence is never revealed across principals.
 *
 * The BFF owns the record; the host owns the session and its schedules.
 * `BackendError`s propagate to the shared `app.onError` mapping.
 */
import type { Context, Hono } from "hono"
import {
  companionCreateSchema,
  companionUpdateSchema,
  DEFAULT_COMPANION_AGENT_ID,
} from "@openchat/contracts"
import type { CompanionListResponse } from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { CompanionStoreFullError } from "./companion-store"
import type { CompanionStore } from "./companion-store"

export interface CompanionRouteDeps {
  backend: ChatBackend
  store: CompanionStore
  /** Workspace directory passed to `createSession` (the port requires one). */
  workspace: string
}

function principal(c: Context<AppEnv>): string | null {
  return c.get("user") ?? null
}

function unauthorized(c: Context<AppEnv>): Response {
  return jsonError(c, 401, "unauthorized", "Authentication required")
}

function notFound(c: Context<AppEnv>): Response {
  return jsonError(c, 404, "not_found", "Companion not found")
}

function isMissingSession(error: unknown): boolean {
  return error instanceof BackendError && error.code === "not_found"
}

export function registerCompanionRoutes(app: Hono<AppEnv>, deps: CompanionRouteDeps): void {
  const { backend, store, workspace } = deps

  app.get("/api/companions", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    c.header("Cache-Control", "no-store")
    return c.json({ companions: store.list(user) } satisfies CompanionListResponse)
  })

  app.post("/api/companions", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = companionCreateSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const agentID = parsed.data.agentID ?? DEFAULT_COMPANION_AGENT_ID
    const session = await backend.createSession({
      title: parsed.data.displayName,
      directory: workspace,
      agent: agentID,
    })
    try {
      const record = store.create(user, {
        agentID,
        sessionID: session.id,
        displayName: parsed.data.displayName,
        ...(parsed.data.petID === undefined ? {} : { petID: parsed.data.petID }),
        ...(parsed.data.systemPrompt === undefined
          ? {}
          : { systemPrompt: parsed.data.systemPrompt }),
      })
      c.header("Cache-Control", "no-store")
      return c.json(record, 201)
    } catch (error) {
      // The host session exists but the record does not: best-effort cascade so
      // a failed write cannot leave an unreachable long-lived session behind.
      await backend.deleteSession(session.id).catch(() => {})
      if (error instanceof CompanionStoreFullError) {
        return jsonError(c, 409, "companion_limit", "Companion limit reached")
      }
      return jsonError(c, 500, "internal_error", "Companion could not be stored")
    }
  })

  app.get("/api/companions/:id", (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const record = store.get(user, c.req.param("id"))
    if (!record) return notFound(c)
    c.header("Cache-Control", "no-store")
    return c.json(record)
  })

  app.patch("/api/companions/:id", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    const existing = store.get(user, id)
    if (!existing) return notFound(c)
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = companionUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    // The host rename comes first: a failed rename must not leave the BFF name
    // disagreeing with the long-lived session's title.
    const nextName = parsed.data.displayName
    const renamed = nextName !== undefined && nextName !== existing.displayName
    if (renamed && nextName !== undefined) {
      await backend.renameSession(existing.sessionID, nextName)
    }
    const rollbackRename = async () => {
      if (renamed) await backend.renameSession(existing.sessionID, existing.displayName).catch(() => {})
    }
    let updated
    try {
      updated = store.update(user, id, parsed.data)
    } catch (error) {
      // Best-effort: a store write failure must not keep the renamed session
      // while the BFF record still carries the old name.
      await rollbackRename()
      throw error
    }
    if (!updated) {
      await rollbackRename()
      return notFound(c)
    }
    c.header("Cache-Control", "no-store")
    return c.json(updated)
  })

  app.delete("/api/companions/:id", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    const record = store.get(user, id)
    if (!record) return notFound(c)
    try {
      await backend.deleteSession(record.sessionID)
    } catch (error) {
      // A session already gone on the host still removes the stale record.
      if (!isMissingSession(error)) throw error
    }
    store.remove(user, id)
    return c.json({ ok: true })
  })

  app.post("/api/companions/:id/pause", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const record = store.get(user, c.req.param("id"))
    if (!record) return notFound(c)
    await backend.pauseSession(record.sessionID)
    return c.json({ ok: true })
  })

  app.post("/api/companions/:id/resume", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const record = store.get(user, c.req.param("id"))
    if (!record) return notFound(c)
    await backend.resumeSession(record.sessionID)
    return c.json({ ok: true })
  })

  app.post("/api/companions/:id/freeze", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    const record = store.get(user, id)
    if (!record) return notFound(c)
    await backend.pauseSession(record.sessionID)
    const schedules = await backend.listSchedules(record.sessionID)
    const paused: string[] = []
    for (const schedule of schedules) {
      if (schedule.status !== "active") continue
      await backend.pauseSchedule(schedule.id)
      paused.push(schedule.id)
    }
    const frozenScheduleIDs = [...new Set([...(record.frozenScheduleIDs ?? []), ...paused])]
    // A persist failure here leaves the session and the paused schedules
    // without recorded ids: the owner recovers with /resume (and /tasks).
    // Accepted partial-state window, documented in docs/implementation/55.
    const frozen = store.update(user, id, { frozenScheduleIDs })
    if (!frozen) return notFound(c)
    c.header("Cache-Control", "no-store")
    return c.json(frozen)
  })

  app.post("/api/companions/:id/unfreeze", async (c) => {
    const user = principal(c)
    if (!user) return unauthorized(c)
    const id = c.req.param("id")
    const record = store.get(user, id)
    if (!record) return notFound(c)
    for (const scheduleID of record.frozenScheduleIDs ?? []) {
      try {
        await backend.resumeSchedule(scheduleID)
      } catch (error) {
        // A schedule deleted while frozen is nothing to resume.
        if (!isMissingSession(error)) throw error
      }
    }
    // Thaw the Companion itself only after its schedules were resumed, so a
    // failed schedule resume leaves it frozen instead of half-running.
    await backend.resumeSession(record.sessionID)
    const thawed = store.update(user, id, { frozenScheduleIDs: [] })
    if (!thawed) return notFound(c)
    c.header("Cache-Control", "no-store")
    return c.json(thawed)
  })
}
