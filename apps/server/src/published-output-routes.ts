import type { Context, Hono } from "hono"
import { BackendError, type ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { SessionAccess } from "./chat-files"
import { jsonError } from "./http"

export function registerPublishedOutputRoutes(
  app: Hono<AppEnv>,
  deps: { backend: ChatBackend; canAccessSession: SessionAccess },
): void {
  const handle = async (c: Context<AppEnv>, preview: boolean): Promise<Response> => {
    c.header("Cache-Control", "no-store")
    const notFound = () => jsonError(c, 404, "not_found", "Published file unavailable; refresh history")
    const sessionID = c.req.param("sessionID") ?? ""
    const outputID = c.req.param("outputID") ?? ""
    const hints = c.req.queries("before") ?? []
    const before = hints[0]
    if (!sessionID || sessionID.length > 200 || !/^[0-9a-f]{32}$/.test(outputID) ||
      hints.length > 1 || (before !== undefined && !/^[1-9][0-9]{0,18}$/.test(before))) return notFound()
    if (!deps.backend.readPublishedOutput || !deps.backend.listOwnedSessionIDs) return notFound()
    try {
      if (!(await deps.canAccessSession(c, sessionID)) ||
        !(await deps.backend.listOwnedSessionIDs({ requireComplete: true })).includes(sessionID)) return notFound()
      const result = await deps.backend.readPublishedOutput(sessionID, outputID, before, preview)
      return new Response(result.bytes as unknown as BodyInit, {
        status: 200,
        headers: {
          "content-type": result.contentType,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          ...(preview ? {} : {
            "content-disposition": "attachment",
            "content-security-policy": "default-src 'none'; sandbox",
          }),
        },
      })
    } catch (error) {
      if (error instanceof BackendError && (error.code === "not_found" || error.code === "invalid" || error.code === "unsupported")) return notFound()
      return jsonError(c, 502, "unavailable", "Published file could not be loaded")
    }
  }
  app.get("/api/sessions/:sessionID/published-outputs/:outputID/download", (c) => handle(c, false))
  app.get("/api/sessions/:sessionID/published-outputs/:outputID/preview", (c) => handle(c, true))
}
