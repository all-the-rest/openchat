import type { Context, Hono } from "hono"
import { sessionAttentionRequestSchema } from "@openchat/contracts"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { EventSource } from "./events-route"
import { BODY_TOO_LARGE, INVALID_JSON, jsonError, payloadTooLarge, readJson } from "./http"
import { attentionEvent, type SessionAttentionStore } from "./session-attention-store"

const safeSession = (id: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)

/** Recheck the real owner on every operation; readable grants are not ownership. */
export function registerSessionAttentionRoutes(
  app: Hono<AppEnv>, backend: ChatBackend, store: SessionAttentionStore, events: EventSource,
  eligible: (c: Context<AppEnv>) => boolean = () => true,
): void {
  app.get("/api/session-attention", async (c) => {
    c.header("Cache-Control", "no-store")
    if (!backend.listOwnedSessionIDs) return c.json({ error: { code: "unsupported", message: "Attention state is unavailable" } }, 501)
    if (!eligible(c)) return c.json({ sessions: [] })
    const ids = await backend.listOwnedSessionIDs()
    return c.json({ sessions: ids.filter(safeSession).map((id) => ({ sessionID: id, ...store.get(c.get("user"), id) })) })
  })
  app.get("/api/sessions/:id/attention", async (c) => {
    c.header("Cache-Control", "no-store")
    const id = c.req.param("id")
    if (!backend.listOwnedSessionIDs) return c.json({ error: { code: "unsupported", message: "Attention state is unavailable" } }, 501)
    if (!eligible(c) || !safeSession(id) || !(await backend.listOwnedSessionIDs()).includes(id)) return jsonError(c, 404, "session_unknown", "Unknown chat")
    return c.json(store.get(c.get("user"), id))
  })
  app.patch("/api/sessions/:id/attention", async (c) => {
    c.header("Cache-Control", "no-store")
    const id = c.req.param("id")
    if (!backend.listOwnedSessionIDs) return c.json({ error: { code: "unsupported", message: "Attention state is unavailable" } }, 501)
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = sessionAttentionRequestSchema.safeParse(body)
    if (!parsed.success) return jsonError(c, 400, "invalid_request", "Invalid attention update")
    if (!eligible(c) || !safeSession(id) || !(await backend.listOwnedSessionIDs()).includes(id)) return jsonError(c, 404, "session_unknown", "Unknown chat")
    const principal = c.get("user")
    const result = store.update(principal, id, parsed.data)
    if (result.conflict) return c.json({ error: { code: "attention_conflict", message: "Attention state changed" }, state: result.state }, 409)
    if (result.changed) events.emit?.(principal, attentionEvent(id, result.state))
    return c.json(result.state)
  })
}
