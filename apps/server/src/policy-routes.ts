import type { Context, Hono } from "hono"
import type { ChatBackend } from "@openchat/opencode"
import {
  createCustomRuleRequestSchema,
  markHandoffHandledRequestSchema,
  putAgentInstructionsRequestSchema,
  updateCustomRuleRequestSchema,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { clientAddress, requireAdmin } from "./middleware"
import type { FixedWindowThrottle } from "./throttle"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"

export interface PolicyRouteDeps {
  backend: ChatBackend
  config: EnvConfig
  /** Shared apps-action budget (10/60 s per address), counted before bodies. */
  actionThrottle: FixedWindowThrottle
}

/** Counts one mutation against the shared budget before any body is read. */
function throttleGuard(c: Context<AppEnv>, deps: PolicyRouteDeps): Response | undefined {
  const address = clientAddress(c, deps.config.TRUST_PROXY)
  const throttle = deps.actionThrottle.check(address)
  if (throttle.limited) {
    c.header("Retry-After", String(throttle.retryAfterSeconds))
    return jsonError(c, 429, "too_many_requests", "Too many app actions")
  }
  deps.actionThrottle.record(address)
  return undefined
}

/**
 * Owner policy (#73): per-agent instructions, custom-rule CRUD and session
 * handoffs. Instructions are per-agent standing text (the per-session
 * `putInstruction` the memory index uses is a different port method and is
 * not touched here); the host's 8000-character cap is enforced by the
 * contract schema at this boundary and again by the adapters. Every
 * mutation counts against the shared apps-action throttle before its body
 * is read; reads are unthrottled. Adapter
 * `BackendError`s keep the global status mapping (invalid 400 for the cap
 * or an unknown agent on Hans, not_found 404 for a foreign rule/handoff,
 * unsupported 501 where the host has no policy surface).
 */
export function registerPolicyRoutes(app: Hono<AppEnv>, deps: PolicyRouteDeps): void {
  const { backend } = deps

  app.get("/api/agents/:id/instructions", async (c) => {
    return c.json(await backend.getAgentInstructions(c.req.param("id")))
  })

  app.put("/api/agents/:id/instructions", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = putAgentInstructionsRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(
      await backend.putAgentInstructions(c.req.param("id"), parsed.data.instructions),
    )
  })

  app.get("/api/rules", async (c) => {
    return c.json(await backend.listRules())
  })

  app.post("/api/rules", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = createCustomRuleRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(await backend.createRule(parsed.data), 201)
  })

  app.patch("/api/rules/:id", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = updateCustomRuleRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(await backend.updateRule(c.req.param("id"), parsed.data))
  })

  app.delete("/api/rules/:id", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    await backend.deleteRule(c.req.param("id"))
    return c.json({ ok: true })
  })

  app.get("/api/sessions/:id/handoffs", async (c) => {
    return c.json(await backend.listSessionHandoffs(c.req.param("id")))
  })

  app.patch("/api/sessions/:id/handoffs/:handoffID", async (c) => {
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = markHandoffHandledRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    await backend.markHandoffHandled(c.req.param("id"), c.req.param("handoffID"))
    return c.json({ ok: true })
  })
}
