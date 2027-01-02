import type { Hono } from "hono"
import { MAX_AVAILABILITY_PREVIEW_MODELS, modelAvailabilityPolicySchema, modelAvailabilityPreviewResponseSchema, previewModelAvailability } from "@openchat/contracts"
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
  app.post("/api/admin/models/availability/preview", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    const policy = modelAvailabilityPolicySchema.safeParse(body)
    if (!policy.success) return jsonError(c, 400, "invalid_request", "Invalid preview policy")
    try {
      // Same caller-filtered catalogue as /api/models; never accept caller-supplied candidates.
      const catalogue = await backend.listModels()
      if (catalogue.length > MAX_AVAILABILITY_PREVIEW_MODELS) return jsonError(c, 422, "preview_limit", "Preview exceeds its limits")
      const decisions = previewModelAvailability(policy.data, catalogue.map((model) => ({
        providerID: model.providerID, modelID: model.id, configuredAndPermitted: true,
      })))
      if (decisions === null) return jsonError(c, 422, "preview_limit", "Preview exceeds its limits")
      const response = modelAvailabilityPreviewResponseSchema.safeParse({ rows: catalogue.map((model, index) => ({
        providerID: model.providerID, modelID: model.id, enabled: decisions[index]!.enabled,
      })) })
      if (!response.success) return jsonError(c, 409, "preview_catalogue", "Catalogue cannot be previewed")
      return c.json(response.data)
    } catch {
      return jsonError(c, 502, "preview_unavailable", "Model catalogue could not be read")
    }
  })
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
      if (!catalogue.some((model) => model.id === modelId)) return jsonError(c, 400, "invalid_model", "Model unavailable")
      const result = await backend.setAdminDefaultModel(modelId)
      if (result.modelId !== modelId) return jsonError(c, 502, "model_default_unavailable", "Host default could not be confirmed")
      return c.json({ modelId: result.modelId })
    } catch {
      return jsonError(c, 502, "model_default_unavailable", "Host default could not be changed")
    }
  })
}
