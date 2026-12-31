import type { Context, Hono } from "hono"
import { MEMORY_INDEX_KEY } from "@openchat/contracts"
import type { ChatBackend } from "@openchat/opencode"
import { requireCapabilityPort } from "./capability-routes"
import {
  compactRequestSchema,
  createSessionRequestSchema,
  renameSessionRequestSchema,
  setSessionFlagsRequestSchema,
  TRANSCRIPT_PAGE_DEFAULT,
  TRANSCRIPT_PAGE_MAX,
  TRANSCRIPT_PAGE_MAX_BYTES,
} from "@openchat/contracts"
import type { InboxResponse, SessionInfo } from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { clientAddress } from "./middleware"
import type { MemoryInvalidator } from "./memory-instructions"
import type { FixedWindowThrottle } from "./throttle"
import type { createMemoryStore } from "./memory-store"

export interface SessionMemory {
  store: ReturnType<typeof createMemoryStore>
  invalidator: MemoryInvalidator
}

export interface SessionRouteDeps {
  config: EnvConfig
  backend: ChatBackend
  memory: SessionMemory
  /** Drops server-owned turn state once the chat no longer exists. */
  forget?: (sessionID: string) => void
  /**
   * Records that the backend just returned this session to this principal
   * (#99). Only authoritative reads call it - a request path is never a claim.
   */
  noteOwner?: (sessionID: string, principal: string) => void
  /** Shared apps-action budget (10/60 s per address) for pause/resume. */
  actionThrottle: FixedWindowThrottle
}

/**
 * Chat lifecycle: list, create, rename, delete, messages, inbox, interrupt and
 * compaction. Rename and delete live here so every session mutation goes
 * through one file; the memory index is planted on create and on discovery.
 */
export function registerSessionRoutes(app: Hono<AppEnv>, deps: SessionRouteDeps): void {
  const { config, backend, memory } = deps

  app.get("/api/sessions", async (c) => {
    const sessions = await backend.listSessions()
    // Hans returned exactly this principal's sessions, so this is an
    // authoritative owner record (a document receipt may resolve it later).
    for (const session of sessions) deps.noteOwner?.(session.id, c.get("user"))
    // Sessions created in the Code UI (or by the host) never pass through the
    // create route below. Listing sessions is the bounded discovery point that
    // plants the memory index into those sessions; a session that already got
    // it is skipped, so this stays O(sessions), writes once and reuses the
    // list the route already paid for.
    await memory.invalidator.discover(sessions)
    return c.json(sessions satisfies SessionInfo[])
  })

  app.post("/api/sessions", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = createSessionRequestSchema.safeParse(body ?? {})
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    if (parsed.data.capabilities !== undefined) requireCapabilityPort(config, backend)
    const session = await backend.createSession({
      title: parsed.data.title,
      directory: config.WORKSPACE_DIR,
      model: parsed.data.model,
      agent: parsed.data.agent,
      ...(parsed.data.capabilities === undefined ? {} : { capabilities: parsed.data.capabilities }),
    })
    // The host created it for this principal; record it before any turn can
    // author a document receipt for it.
    deps.noteOwner?.(session.id, c.get("user"))
    try {
      // The injected index is a convenience, never a reason to fail a create:
      // store and host errors are both ignored here.
      const value = memory.store.index().index
      await backend.putInstruction(session.id, MEMORY_INDEX_KEY, value)
      memory.invalidator.noteSession(session.id)
      // Discovery must not plant a second copy into this session.
      memory.invalidator.markInjected(session.id)
    } catch (error) {
      // Session creation succeeds even when the host has no instruction port.
      // An unsupported put is terminal (e.g. Hans): mark injected so neither
      // discovery nor invalidation retries it, and do not note the session
      // active-as-planted. Other failures stay noted for a later retry;
      // without the injected mark, discovery also retries the index.
      if ((error as { code?: unknown })?.code === "unsupported") {
        memory.invalidator.markInjected(session.id)
      } else {
        memory.invalidator.noteSession(session.id)
      }
    }
    return c.json(session satisfies SessionInfo)
  })

  // Partial update of one chat: either a rename (`title`) or a pin/archive
  // flag update (`pinned`/`archived`), never both in one call — a mixed body
  // is rejected instead of silently dropping one half. Which update was
  // asked for is decided by the keys present; the matching schema then
  // validates the values (unknown keys are stripped, as in every schema).
  // Both answers carry the refreshed row so the sidebar and heading update
  // at once.
  app.patch("/api/sessions/:id", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record =
      body !== null && typeof body === "object" && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : undefined
    if (record && "capabilities" in record) {
      return jsonError(c, 400, "invalid_request", "Use the session capabilities route")
    }
    if (record && ("pinned" in record || "archived" in record)) {
      if ("title" in record) {
        return jsonError(
          c,
          400,
          "invalid_request",
          "Provide either title or pinned/archived, not both",
        )
      }
      const parsedFlags = setSessionFlagsRequestSchema.safeParse(body)
      if (!parsedFlags.success) {
        return jsonError(c, 400, "invalid_request", invalidMessage(parsedFlags.error))
      }
      const flagged = await backend.setSessionFlags(c.req.param("id"), {
        pinned: parsedFlags.data.pinned,
        archived: parsedFlags.data.archived,
      })
      return c.json(flagged satisfies SessionInfo)
    }
    const parsed = renameSessionRequestSchema.safeParse(body ?? {})
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const session = await backend.renameSession(c.req.param("id"), parsed.data.title)
    return c.json(session satisfies SessionInfo)
  })

  // Delete is state-changing, so the JSON content-type rule applies and the
  // client sends an empty object body. Unknown ids are a stable 404.
  app.delete("/api/sessions/:id", async (c) => {
    const sessionID = c.req.param("id")
    await backend.deleteSession(sessionID)
    // A deleted chat can never emit a terminal event again; keeping its
    // registration would leave the engine waiting on a turn that cannot finish.
    deps.forget?.(sessionID)
    return c.json({ ok: true })
  })

  app.get("/api/sessions/:id/messages", async (c) => {
    return c.json(await backend.listMessages(c.req.param("id")))
  })

  // Additive route: old clients keep the existing raw array response above.
  // Never fall back to that unbounded endpoint for an opt-in page.
  app.get("/api/sessions/:id/messages/page", async (c) => {
    c.header("Cache-Control", "no-store")
    const limits = c.req.queries("limit") ?? []
    const beforeValues = c.req.queries("before") ?? []
    const limitText = limits[0]
    const before = beforeValues[0]
    const limit = limitText === undefined ? TRANSCRIPT_PAGE_DEFAULT : Number(limitText)
    if (limits.length > 1 || beforeValues.length > 1
      || (limitText !== undefined && !/^[1-9][0-9]{0,2}$/.test(limitText))
      || limit > TRANSCRIPT_PAGE_MAX
      || (before !== undefined && (before.length === 0 || before.length > 200
        || /[\u0000-\u0020\u007f]/.test(before)))) {
      return jsonError(c, 400, "invalid_request", "Invalid transcript page parameters")
    }
    const page = await backend.listMessagePage(c.req.param("id"), {
      limit,
      ...(before === undefined ? {} : { before }),
    })
    // Bound the *serialized* UTF-8 envelope, including metadata/escaping.
    // The host may have returned a smaller raw body that expands on projection.
    const body = JSON.stringify(page)
    if (Buffer.byteLength(body, "utf8") > TRANSCRIPT_PAGE_MAX_BYTES) {
      return jsonError(c, 413, "payload_too_large", "Transcript page exceeds the byte limit")
    }
    return c.body(body, 200, { "Content-Type": "application/json; charset=utf-8" })
  })

  app.get("/api/sessions/:id/inbox", async (c) => {
    const entries = await backend.listInbox(c.req.param("id"))
    return c.json({ entries } satisfies InboxResponse)
  })

  // DELETE is state-changing, so the existing JSON content-type rule applies;
  // clients send `Content-Type: application/json` even though the body is empty.
  app.delete("/api/sessions/:id/inbox/:messageID", async (c) => {
    await backend.cancelQueued(c.req.param("id"), c.req.param("messageID"))
    return c.json({ ok: true })
  })

  app.post("/api/sessions/:id/interrupt", async (c) => {
    await backend.interrupt(c.req.param("id"))
    return c.json({ ok: true })
  })

  // Pause/resume (#73): no body — the port carries no fields and the Hans
  // adapter sends the empty object its strict route requires. Both are
  // idempotent and answer the refreshed row; hosts without a pause concept
  // answer the adapter's `unsupported` (501 via `app.onError`).
  // Pause/resume share the apps-action budget, counted before the host
  // call: ten attempts per minute per address, like every other mutation
  // surface added in the #70/#71/#73 backend wave.
  const pauseGuard = (c: Context<AppEnv>): number | undefined => {
    const address = clientAddress(c, config.TRUST_PROXY)
    const throttle = deps.actionThrottle.check(address)
    if (throttle.limited) return throttle.retryAfterSeconds
    deps.actionThrottle.record(address)
    return undefined
  }

  app.post("/api/sessions/:id/pause", async (c) => {
    const retryAfter = pauseGuard(c)
    if (retryAfter !== undefined) {
      c.header("Retry-After", String(retryAfter))
      return jsonError(c, 429, "too_many_requests", "Too many app actions")
    }
    return c.json(await backend.pauseSession(c.req.param("id")) satisfies SessionInfo)
  })

  app.post("/api/sessions/:id/resume", async (c) => {
    const retryAfter = pauseGuard(c)
    if (retryAfter !== undefined) {
      c.header("Retry-After", String(retryAfter))
      return jsonError(c, 429, "too_many_requests", "Too many app actions")
    }
    return c.json(await backend.resumeSession(c.req.param("id")) satisfies SessionInfo)
  })

  // Manual compaction. The host rejects a streaming session with `conflict`,
  // which `createApp` maps to 409; the transcript then renders the failure
  // event and offers a retry. The optional `id` makes a retried request
  // idempotent: the host requires the `msg_` prefix on that field.
  app.post("/api/sessions/:id/compact", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = compactRequestSchema.safeParse(body ?? {})
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const outcome = await backend.compact(c.req.param("id"), {
      reason: "manual",
      id: parsed.data.id,
    })
    return c.json({ ok: true, status: outcome.status })
  })
}
