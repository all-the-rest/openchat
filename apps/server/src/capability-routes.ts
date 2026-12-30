import type { Hono } from "hono"
import { patchCapabilitiesSchema } from "@openchat/contracts"
import { BackendError, type ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { BODY_TOO_LARGE, INVALID_JSON, invalidMessage, jsonError, payloadTooLarge, readJson } from "./http"

/** Never expose an installation service-account union to multiple signed-in accounts.
 * Basic-mode deployments have exactly one BFF credential; account/header modes
 * must forward their authenticated user to Hans. Fake fixtures own their own scope.
 */
export function hasCapabilityIdentity(config: EnvConfig): boolean {
  return config.BACKEND_MODE !== "hans" || config.AUTH_MODE === "basic" || Boolean(config.HANS_SSO_HEADER)
}

export function requireCapabilityPort(config: EnvConfig, backend: ChatBackend) {
  if (!hasCapabilityIdentity(config)) {
    throw new BackendError("unsupported", "Native runtime capabilities require per-account Hans identity")
  }
  if (!backend.capabilities) throw new BackendError("unsupported", "The host does not support native runtime capabilities")
  return backend.capabilities
}

/** Native host authority only. Never infer activation by global Apps/admin APIs. */
export function registerCapabilityRoutes(app: Hono<AppEnv>, config: EnvConfig, backend: ChatBackend): void {
  const port = () => requireCapabilityPort(config, backend)
  app.get("/api/capabilities", async (c) => c.json(await port().registry()))
  app.get("/api/sessions/:id/capabilities", async (c) => c.json(await port().session(c.req.param("id"))))
  app.patch("/api/sessions/:id/capabilities", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = patchCapabilitiesSchema.safeParse(body)
    if (!parsed.success) return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    return c.json(await port().patch(c.req.param("id"), parsed.data))
  })
}
