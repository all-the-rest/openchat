import type { Hono } from "hono"
import { durableTextObservationInputSchema, durableTextObservationSchema } from "@openchat/contracts"
import { BackendError, type ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { BODY_TOO_LARGE, jsonError, payloadTooLarge, readJson } from "./http"
import { hasCapabilityIdentity } from "./capability-routes"

/** Receipt observation only. No sending, retrying, mutation or prompt path.
 * Existing authenticated Hans owner is always forwarded by middleware. */
export function registerDurableTextReceiptRoute(app: Hono<AppEnv>, config: EnvConfig, backend: ChatBackend): void {
  app.post("/api/sessions/:id/receipt", async (c) => {
    c.header("Cache-Control", "no-store")
    const notFound = () => jsonError(c, 404, "not_found", "Receipt unavailable")
    const unavailable = () => jsonError(c, 502, "unavailable", "Receipt observation unavailable")
    const unsupported = () => c.json({ error: { code: "unsupported", message: "Receipt observation is unavailable" } }, 501)
    const sessionID = c.req.param("id")
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(sessionID)) return notFound()
    if (!hasCapabilityIdentity(config) || !backend.listOwnedSessionIDs ||
        !backend.observeDurableText || !backend.durableTextReceiptObservationSupported) return unsupported()
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    const input = durableTextObservationInputSchema.safeParse(body)
    if (!input.success) return jsonError(c, 400, "invalid_request", "Invalid receipt observation")
    try {
      const ownedIDs = await backend.listOwnedSessionIDs({ requireComplete: true })
      if (!Array.isArray(ownedIDs) || !ownedIDs.every(id => typeof id === "string" && id.length > 0) || new Set(ownedIDs).size !== ownedIDs.length)
        return unavailable()
      if (!ownedIDs.includes(sessionID)) return notFound()
      if (await backend.durableTextReceiptObservationSupported() !== true) return unsupported()
      const observation = durableTextObservationSchema.safeParse(await backend.observeDurableText(sessionID, input.data))
      if (!observation.success || observation.data.operationId !== input.data.operationId) return unavailable()
      return c.json(observation.data)
    } catch (error) {
      // Hans independently rechecks ownership at observation, even if the
      // preceding inventory listed a session that was just deleted.
      if (error instanceof BackendError && error.code === "not_found") return notFound()
      if (error instanceof BackendError && error.code === "unsupported") return unsupported()
      if (error instanceof BackendError && error.code === "invalid") return jsonError(c, 400, "invalid_request", "Invalid receipt observation")
      return unavailable()
    }
  })
}
