/**
 * Chat share links (#58): mint, inspect, revoke, and the anonymous read.
 *
 * The public read is the only `/api/*` route outside the session guard; it is
 * a bearer-token lookup, runs the backend read in the link owner's identity,
 * and returns text turns only. Everything else here is owner-scoped.
 */
import type { Context, Hono } from "hono"
import { BackendError, runWithHansUser } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type {
  Message,
  SharedChat,
  SharedChatMessage,
  ShareLink,
  ShareLinkStatus,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import { jsonError } from "./http"
import {
  isActive,
  ShareStoreError,
  type ShareStore,
} from "./share-store"

/** Prefix of the anonymous read; the auth middleware exempts exactly this. */
export const PUBLIC_SHARE_PREFIX = "/api/share/"

/**
 * The one unauthenticated request shape: a GET under the public prefix. Both
 * the Hono middleware and the node adapter's pre-buffering gate use this, so
 * the owner routes (`/api/shares/*`) and every non-GET stay gated.
 */
export function isPublicSharePath(method: string, path: string): boolean {
  return method === "GET" && path.startsWith(PUBLIC_SHARE_PREFIX)
}

export interface ShareRouteDeps {
  backend: ChatBackend
  store: ShareStore
  /** Proves the caller owns the chat (the chat-file routes' check). */
  canAccessSession: (c: Context<AppEnv>, sessionID: string) => Promise<boolean>
}

/**
 * The public transcript: user and assistant text parts only. Reasoning, tool
 * calls and outputs, errors and artifacts never leave the BFF through a link.
 */
export function sharedMessages(messages: readonly Message[]): SharedChatMessage[] {
  const shared: SharedChatMessage[] = []
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue
    const text = message.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n\n")
      .trim()
    if (text.length === 0) continue
    shared.push({ id: message.id, role: message.role, text, created: message.created })
  }
  return shared
}

/** The public URL is a path; the owner's browser resolves it on the same origin. */
export function shareUrl(token: string): string {
  return `/shared/${encodeURIComponent(token)}`
}

/**
 * Answers a store failure instead of leaking it as a stack trace. A corrupt
 * store is an operator problem, not a client one, so it is a 500 either way.
 */
async function guarded<T>(
  c: Context<AppEnv>,
  run: () => Promise<T>,
): Promise<T | Response> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ShareStoreError) {
      return jsonError(c, 500, "share_store_unavailable", "Share links are unavailable")
    }
    throw error
  }
}

export function registerShareRoutes(app: Hono<AppEnv>, deps: ShareRouteDeps): void {
  const { backend, store } = deps

  /** The chat as the caller sees it; undefined when they do not own it. */
  const ownedSession = async (c: Context<AppEnv>, sessionID: string) => {
    if (!(await deps.canAccessSession(c, sessionID))) return undefined
    return (await backend.listSessions()).find((session) => session.id === sessionID)
  }

  // The active link of one chat, without the URL: the token is only ever
  // returned by the mint below, so it cannot be rediscovered here.
  app.get("/api/sessions/:id/share", async (c) => {
    const sessionID = c.req.param("id")
    const session = await ownedSession(c, sessionID)
    if (!session) return jsonError(c, 404, "session_unknown", "Session not found")
    const answer = await guarded(c, async () => {
      const record = await store.activeForSession(sessionID)
      return c.json({
        share: record
          ? { id: record.id, createdAt: record.createdAt, expiresAt: record.expiresAt }
          : null,
      } satisfies ShareLinkStatus)
    })
    return answer
  })

  // Mints (and rotates) the link. The response is the only place the URL
  // ever appears; a second call revokes the first link.
  app.post("/api/sessions/:id/share", async (c) => {
    const sessionID = c.req.param("id")
    const session = await ownedSession(c, sessionID)
    if (!session) return jsonError(c, 404, "session_unknown", "Session not found")
    const owner = c.get("user")
    const answer = await guarded(c, async () => {
      const { record, token } = await store.mint({
        sessionID,
        owner,
        title: session.title,
      })
      return c.json({
        id: record.id,
        url: shareUrl(token),
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
      } satisfies ShareLink)
    })
    return answer
  })

  // Revokes one link: its owner or an administrator of this deployment.
  app.delete("/api/shares/:id", async (c) => {
    const id = c.req.param("id")
    const record = await guarded(c, () => store.byId(id))
    if (record instanceof Response) return record
    if (!record) return jsonError(c, 404, "not_found", "Share link not found")
    const account = c.get("account")
    const isAdmin =
      !account || account.role === "admin" || account.role === "super-admin"
    if (record.owner !== c.get("user") && !isAdmin) {
      return jsonError(c, 404, "not_found", "Share link not found")
    }
    const answer = await guarded(c, async () => {
      await store.revoke(record.id)
      return c.json({ ok: true })
    })
    return answer
  })

  // The anonymous read. Expired, revoked and unknown links answer the same
  // 404, so a guessed id reveals nothing about links that existed.
  app.get(`${PUBLIC_SHARE_PREFIX}:token`, async (c) => {
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")
    const token = c.req.param("token")
    const answer = await guarded(c, async () => {
      const record = await store.byToken(token)
      if (!record || !isActive(record)) {
        return jsonError(c, 404, "share_unknown", "This link is not available")
      }
      // The visitor has no identity; the read runs as the link's owner, who
      // could see the chat. The scope ends before the response is sent.
      let messages: Message[]
      try {
        messages = await runWithHansUser(record.owner, () =>
          backend.listMessages(record.sessionID),
        )
      } catch (error) {
        // A chat deleted behind the link's back is an unknown link, not a
        // server error; the owner-side revoke normally got there first.
        if (error instanceof BackendError && error.code === "not_found") {
          return jsonError(c, 404, "share_unknown", "This link is not available")
        }
        throw error
      }
      return c.json({
        title: record.title,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
        messages: sharedMessages(messages),
      } satisfies SharedChat)
    })
    return answer
  })
}
