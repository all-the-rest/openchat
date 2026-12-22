/**
 * Owner browser surface proxy (openchat#221, Hans `protocol: 1`).
 *
 * Hans owns the browser, the sandbox and the control lease; these routes only
 * carry the documented subset over the BFF's authenticated session. Every
 * answer is owner-scoped (a foreign chat is the same fixed 404 as an unknown
 * one) and every failure is a fixed string: an upstream message, page content,
 * URL or credential never reaches the web client.
 */
import type { Context, Hono } from "hono"
import { BackendError, BrowserPortError } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import {
  BROWSER_BODY_MAX_BYTES,
  browserActionSchema,
  browserAttachSchema,
  browserControlPatchSchema,
  browserSigninSchema,
  browserStreamTicketSchema,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { SessionAccess } from "./chat-files"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"

/** Fixed client-facing strings; never built from an upstream message. */
export const BROWSER_UNAVAILABLE = "The browser is unavailable"
export const BROWSER_SESSION_UNKNOWN = "Unknown chat"
export const BROWSER_INVALID = "Invalid browser request"
export const BROWSER_CONFLICT = "The browser is controlled elsewhere"
export const BROWSER_FAILED = "The browser did not answer"
export const BROWSER_NOT_FOUND = "Not found"
export const BROWSER_FORBIDDEN = "The browser is not allowed for this account"
export const BROWSER_RATE_LIMITED = "Too many browser requests"

/** Longest id segment accepted from the client before the host is asked. */
const MAX_PARAM = 200

export interface BrowserRouteDeps {
  backend: ChatBackend
  /** Proves the caller owns the chat (the chat-file routes' check). */
  canAccessSession: SessionAccess
}

function bounded(value: string): boolean {
  return value.length > 0 && value.length <= MAX_PARAM
}

/** Maps an adapter failure onto a status plus a fixed message. */
function failure(c: Context<AppEnv>, error: unknown): Response {
  // A real host refusal keeps its status instead of collapsing into 502.
  if (error instanceof BrowserPortError) {
    if (error.status === 403) return jsonError(c, 403, "forbidden", BROWSER_FORBIDDEN)
    if (error.status === 429) {
      const response = jsonError(c, 429, "too_many_requests", BROWSER_RATE_LIMITED)
      if (error.retryAfter !== undefined) {
        response.headers.set("retry-after", String(error.retryAfter))
      }
      return response
    }
  }
  if (error instanceof BackendError) {
    switch (error.code) {
      case "invalid":
        return jsonError(c, 400, "invalid_request", BROWSER_INVALID)
      case "not_found":
        return jsonError(c, 404, "not_found", BROWSER_NOT_FOUND)
      case "conflict":
        return jsonError(c, 409, "conflict", BROWSER_CONFLICT)
      case "unsupported":
        return jsonError(c, 404, "browser_unavailable", BROWSER_UNAVAILABLE)
      case "unavailable":
        return jsonError(c, 502, "browser_unavailable", BROWSER_FAILED)
    }
  }
  return jsonError(c, 502, "browser_unavailable", BROWSER_FAILED)
}

/**
 * Reads and validates one browser body. Cap and schema are both the
 * documented 4 KiB surface: the node adapter only bounds the generic JSON
 * ceiling, so this check is the real limit.
 */
async function readBody<T>(
  c: Context<AppEnv>,
  parse: (value: unknown) => { success: true; data: T } | { success: false },
): Promise<T | Response> {
  const body = await readJson(c, BROWSER_BODY_MAX_BYTES)
  if (body === BODY_TOO_LARGE) return payloadTooLarge(c, BROWSER_BODY_MAX_BYTES)
  if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", BROWSER_INVALID)
  const parsed = parse(body)
  if (!parsed.success) return jsonError(c, 400, "invalid_request", BROWSER_INVALID)
  return parsed.data
}

/** Registers the browser proxy; authentication ran before it. */
export function registerBrowserRoutes(app: Hono<AppEnv>, deps: BrowserRouteDeps): void {
  /**
   * Shared guard: no-store, browser port, owned session. Returns the port and
   * session id, or the response to send instead.
   */
  const guarded = async (
    c: Context<AppEnv>,
  ): Promise<{ port: NonNullable<ChatBackend["browser"]>; sessionID: string } | Response> => {
    c.header("Cache-Control", "no-store")
    const port = deps.backend.browser
    if (!port) return jsonError(c, 404, "browser_unavailable", BROWSER_UNAVAILABLE)
    const sessionID = c.req.param("sessionID") ?? ""
    if (!bounded(sessionID) || !(await deps.canAccessSession(c, sessionID))) {
      return jsonError(c, 404, "session_unknown", BROWSER_SESSION_UNKNOWN)
    }
    return { port, sessionID }
  }

  const param = (c: Context<AppEnv>, name: string): string | null => {
    const value = c.req.param(name) ?? ""
    return bounded(value) ? value : null
  }

  // Attach as viewer or controller; Hans enforces the per-key limits (409).
  app.post("/api/sessions/:sessionID/attachments", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const request = await readBody(c, (value) => browserAttachSchema.safeParse(value))
    if (request instanceof Response) return request
    try {
      return c.json(await gate.port.attach(gate.sessionID, request))
    } catch (error) {
      return failure(c, error)
    }
  })

  app.get("/api/sessions/:sessionID/attachments", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    try {
      return c.json({ data: await gate.port.list(gate.sessionID) })
    } catch (error) {
      return failure(c, error)
    }
  })

  app.delete("/api/sessions/:sessionID/attachments/:attachmentID", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const attachmentID = param(c, "attachmentID")
    if (!attachmentID) return jsonError(c, 404, "not_found", BROWSER_NOT_FOUND)
    try {
      await gate.port.detach(gate.sessionID, attachmentID)
      return c.body(null, 204)
    } catch (error) {
      return failure(c, error)
    }
  })

  // JPEG bytes only; a wrong media type is a fixed 404, never a binary stream
  // with an unexpected label.
  app.get("/api/sessions/:sessionID/browser/frames/:frameID", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const frameID = param(c, "frameID")
    if (!frameID) return jsonError(c, 404, "not_found", BROWSER_NOT_FOUND)
    try {
      const frame = await gate.port.frame(gate.sessionID, frameID)
      // Exact media type, JPEG magic and no sniffing: never forward an
      // unexpected body under an image label.
      const mediaType = frame.contentType.split(";")[0]?.trim().toLowerCase()
      const bytes = frame.bytes
      const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      if (mediaType !== "image/jpeg" || !jpeg) {
        return jsonError(c, 404, "not_found", BROWSER_NOT_FOUND)
      }
      return new Response(bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      })
    } catch (error) {
      return failure(c, error)
    }
  })

  app.post("/api/sessions/:sessionID/browser/actions", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const request = await readBody(c, (value) => browserActionSchema.safeParse(value))
    if (request instanceof Response) return request
    try {
      await gate.port.action(gate.sessionID, request)
      return c.json({ ok: true })
    } catch (error) {
      return failure(c, error)
    }
  })

  app.get("/api/sessions/:sessionID/browser/control", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    try {
      return c.json(await gate.port.control(gate.sessionID))
    } catch (error) {
      return failure(c, error)
    }
  })

  app.patch("/api/sessions/:sessionID/browser/control", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const patch = await readBody(c, (value) => browserControlPatchSchema.safeParse(value))
    if (patch instanceof Response) return patch
    try {
      return c.json(await gate.port.setControl(gate.sessionID, patch))
    } catch (error) {
      return failure(c, error)
    }
  })

  // The ticket is single-use and stays in the first WebSocket message; it is
  // never part of the stream URL.
  app.post("/api/sessions/:sessionID/browser/stream-ticket", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const request = await readBody(c, (value) => browserStreamTicketSchema.safeParse(value))
    if (request instanceof Response) return request
    try {
      return c.json(await gate.port.ticket(gate.sessionID, request))
    } catch (error) {
      return failure(c, error)
    }
  })

  // Private sign-in handoff: values are not echoed, logged or stored.
  app.post("/api/sessions/:sessionID/browser/signin", async (c) => {
    const gate = await guarded(c)
    if (gate instanceof Response) return gate
    const request = await readBody(c, (value) => browserSigninSchema.safeParse(value))
    if (request instanceof Response) return request
    try {
      await gate.port.signin(gate.sessionID, request)
      return c.json({ ok: true })
    } catch (error) {
      return failure(c, error)
    }
  })
}
