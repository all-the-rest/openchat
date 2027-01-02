import type { Hono } from "hono"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import { BODY_TOO_LARGE, jsonError, payloadTooLarge, readJson } from "./http"
import { requireAdmin } from "./middleware"

function selectedModel(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1) return null
  const modelId = (body as Record<string, unknown>).modelId
  if (typeof modelId !== "string" || !modelId || modelId.length > 200 || /[\u0000-\u001f\u007f]/u.test(modelId)) return null
  return modelId
}

/** No service-identity override: the normal per-request Hans principal is used. */
export function registerAdminModelRoutes(app: Hono<AppEnv>, backend: ChatBackend): void {
  app.get("/api/admin/models/default", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    c.header("Cache-Control", "no-store")
    if (!backend.getAdminDefaultModel) return jsonError(c, 503, "model_default_unavailable", "Host default management is unavailable")
    try {
      return c.json(await backend.getAdminDefaultModel())
    } catch {
      return jsonError(c, 502, "model_default_unavailable", "Host default could not be read")
    }
  })
  app.put("/api/admin/models/default", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    c.header("Cache-Control", "no-store")
    if (!backend.setAdminDefaultModel) return jsonError(c, 503, "model_default_unavailable", "Host default management is unavailable")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    const modelId = selectedModel(body)
    if (!modelId) return jsonError(c, 400, "invalid_request", "Invalid model selection")
    try {
      const catalogue = await backend.listModels()
      const matches = catalogue.filter((model) => model.id === modelId)
      if (matches.length !== 1 || matches[0]?.configured === false) return jsonError(c, 400, "invalid_model", "Model unavailable")
      const result = await backend.setAdminDefaultModel(modelId)
      if (result.modelId !== modelId) return jsonError(c, 502, "model_default_unavailable", "Host default could not be confirmed")
      return c.json({ modelId: result.modelId })
    } catch {
      return jsonError(c, 502, "model_default_unavailable", "Host default could not be changed")
    }
  })
}
