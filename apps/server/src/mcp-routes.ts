import type { Context, Hono } from "hono"
import type { ChatBackend } from "@openchat/opencode"
import {
  approveMcpToolsRequestSchema,
  createMcpServerRequestSchema,
  runMcpToolRequestSchema,
  setMcpToolPolicyRequestSchema,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { AppsCache } from "./apps-cache"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { clientAddress, requireAdmin } from "./middleware"
import type { FixedWindowThrottle } from "./throttle"

export interface McpRouteDeps {
  backend: ChatBackend
  cache: AppsCache
  config: EnvConfig
  /** Shared with connect/disconnect: one 10-per-60s budget per address. */
  actionThrottle: FixedWindowThrottle
  /** First account; the email sidecar's shared config belongs to it (#161). */
  ownerPrincipal?: string
}

/**
 * Counts one mutation against the shared app-action budget before any body
 * is read, mirroring the connect/disconnect routes: the budget exists so the
 * route cannot be used as an amplifier, including by invalid calls.
 */
function throttleGuard(
  c: Context<AppEnv>,
  deps: McpRouteDeps,
): Response | undefined {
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
 * MCP server administration and per-tool controls (#70/#71), beside the
 * `/api/apps` inventory. Unlike connect/disconnect these routes do not
 * snapshot-authorise the name: create names a server that must not exist
 * yet, and the detail/tool surfaces carry the host's own visibility and
 * existence checks. Adapter `BackendError`s keep the global status mapping
 * (conflict 409, not_found 404, invalid 400, unsupported 501) because the
 * adapters only ever raise fixed, sanitized messages; the create credential
 * is never echoed by any adapter. Successful create/delete/reconnect
 * invalidate the apps snapshot so the next inventory read is fresh.
 */
export function registerMcpRoutes(app: Hono<AppEnv>, deps: McpRouteDeps): void {
  const { backend } = deps

  app.post("/api/apps", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = createMcpServerRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const created = await backend.createMcpServer(parsed.data)
    deps.cache.invalidate()
    return c.json(created, 201)
  })

  app.post("/api/apps/:name/test", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    return c.json(await backend.testMcpServer(c.req.param("name")))
  })

  app.post("/api/apps/:name/reconnect", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const result = await backend.reconnectMcpServer(c.req.param("name"))
    deps.cache.invalidate()
    return c.json(result)
  })

  app.delete("/api/apps/:name", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    await backend.deleteMcpServer(c.req.param("name"))
    deps.cache.invalidate()
    return c.json({ ok: true })
  })

  app.get("/api/apps/:name/tools", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    return c.json(await backend.listMcpTools(c.req.param("name")))
  })

  app.get("/api/apps/:name/events", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    return c.json(await backend.listMcpServerEvents(c.req.param("name")))
  })

  app.post("/api/apps/:name/tools/refresh", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    return c.json(await backend.refreshMcpTools(c.req.param("name")))
  })

  app.post("/api/apps/:name/tools/approve", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = approveMcpToolsRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(await backend.approveMcpTools(c.req.param("name"), parsed.data))
  })

  app.patch("/api/apps/:name/tools/:tool", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = setMcpToolPolicyRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(
      await backend.setMcpToolPolicy(
        c.req.param("name"),
        c.req.param("tool"),
        parsed.data,
      ),
    )
  })

  app.post("/api/apps/:name/tools/:tool/run", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    // The email sidecar holds one shared config: the owner's mailboxes, and
    // its upstream cannot verify a per-call principal. Until it can, only the
    // owner may run its tools from here (the chat path is documented in
    // docs/implementation/65-email.md as shared with super-admins).
    if (
      c.req.param("name") === "openchat-email" &&
      deps.ownerPrincipal !== undefined &&
      c.get("user") !== deps.ownerPrincipal
    ) {
      return jsonError(c, 403, "forbidden", "Only the deployment owner may run email tools")
    }
    const limited = throttleGuard(c, deps)
    if (limited) return limited
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = runMcpToolRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    return c.json(
      await backend.runMcpTool(c.req.param("name"), c.req.param("tool"), parsed.data),
    )
  })
}
