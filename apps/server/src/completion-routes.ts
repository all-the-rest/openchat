import type { Hono } from "hono"
import type { ChatBackend } from "@openchat/opencode"
import { formReplyRequestSchema, permissionReplyRequestSchema } from "@openchat/contracts"
import type {
  AgentInfo,
  FormsResponse,
  HostDefaultModelResponse,
  ModelInfo,
  PendingApprovalsResponse,
  PendingHandoff,
  PendingPermissionRequest,
  PermissionsResponse,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import { registerAdminModelRoutes } from "./admin-model-routes"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"

/** The model and agent catalogues the browser pickers render. */
export function registerCatalogRoutes(app: Hono<AppEnv>, backend: ChatBackend): void {
  app.get("/api/models", async (c) => c.json(await backend.listModels() satisfies ModelInfo[]))
  // Effective default for this caller; installation-wide writes have a separate admin route.
  app.get("/api/models/default", async (c) => {
    c.header("Cache-Control", "no-store")
    try {
      return c.json({ model: await backend.hostDefaultModel() } satisfies HostDefaultModelResponse)
    } catch {
      return jsonError(
        c,
        502,
        "model_default_unavailable",
        "The host default model could not be read",
      )
    }
  })
  app.get("/api/agents", async (c) => c.json(await backend.listAgents() satisfies AgentInfo[]))
  registerAdminModelRoutes(app, backend)
}

/** Caps of the cross-session approval queue aggregation (#73). */
const QUEUE_MAX_SESSIONS = 50
const QUEUE_CONCURRENCY = 4
/** Overall aggregation budget; unfinished chats count as failed reads. */
const QUEUE_BUDGET_MS = 8_000

export interface QueueAggregationOptions {
  maxSessions?: number
  concurrency?: number
  budgetMs?: number
}

function isUnsupported(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "unsupported"
  )
}

/**
 * The queue aggregation behind `GET /api/permissions`, exported for tests.
 * Four workers walk the most recently updated chats; each reads that
 * chat's permissions+handoffs pair in parallel (so up to 8 host calls are
 * in flight — the bound is 4 *sessions*, stated honestly in the contract).
 * A session counts as checked only when its permissions read fulfilled;
 * rejections and chats still unfinished at the deadline count failed.
 * The budget clock starts at entry, before the session list, so a slow
 * list consumes it too; if the list itself outlasts the budget the
 * answer still waits for it to settle (host-bounded), with no reads
 * after the deadline. Once the deadline passes, workers stop taking
 * new chats and late completions cannot write into the answered slots
 * (guarded by `settled`).
 */
export async function aggregatePendingApprovals(
  backend: ChatBackend,
  options: QueueAggregationOptions = {},
): Promise<PendingApprovalsResponse> {
  const maxSessions = options.maxSessions ?? QUEUE_MAX_SESSIONS
  const concurrency = options.concurrency ?? QUEUE_CONCURRENCY
  const budgetMs = options.budgetMs ?? QUEUE_BUDGET_MS
  const deadline = Date.now() + budgetMs
  const sessions = [...(await backend.listSessions())].sort(
    (left, right) => right.updated - left.updated,
  )
  const truncated = sessions.length > maxSessions
  const checked = sessions.slice(0, maxSessions)
  type Slot = {
    requests: PendingPermissionRequest[]
    handoffs: PendingHandoff[]
    permissionsOk: boolean
    handoffsOk: boolean
    handoffsUnsupported: boolean
    handoffsFailed: boolean
  }
  const perSession: Slot[] = checked.map(() => ({
    requests: [],
    handoffs: [],
    permissionsOk: false,
    handoffsOk: false,
    handoffsUnsupported: false,
    handoffsFailed: false,
  }))
  let settled = false
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      if (settled) return
      const index = cursor
      cursor += 1
      if (index >= checked.length) return
      const session = checked[index]!
      const slot = perSession[index]!
      const [permissions, handoffs] = await Promise.allSettled([
        backend.listPermissions(session.id),
        backend.listSessionHandoffs(session.id),
      ])
      if (settled) return
      if (permissions.status === "fulfilled") {
        slot.permissionsOk = true
        slot.requests = permissions.value.map((request) => ({
          ...request,
          sessionTitle: session.title,
        }))
      }
      if (handoffs.status === "fulfilled") {
        slot.handoffsOk = true
        slot.handoffs = handoffs.value
          .filter((handoff) => handoff.status === "pending")
          .map((handoff) => ({ ...handoff, sessionTitle: session.title }))
      } else if (isUnsupported(handoffs.reason)) {
        slot.handoffsUnsupported = true
      } else {
        slot.handoffsFailed = true
      }
    }
  }
  const remainingMs = Math.max(0, deadline - Date.now())
  const workers =
    remainingMs > 0
      ? Promise.all(Array.from({ length: Math.min(concurrency, checked.length) }, () => worker()))
      : Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      workers,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, remainingMs)
      }),
    ])
  } finally {
    settled = true
    if (timer !== undefined) clearTimeout(timer)
  }
  const sessionsChecked = perSession.filter((slot) => slot.permissionsOk).length
  const anyHandoffsOk = perSession.some((slot) => slot.handoffsOk)
  const anyHandoffsFailed = perSession.some((slot) => slot.handoffsFailed)
  const anyHandoffsUnsupported = perSession.some((slot) => slot.handoffsUnsupported)
  // False only when at least one handoff read completed `unsupported` and
  // none succeeded or failed transiently (the live host). No completed
  // read at all (deadline/outage) is unknown support, treated as possibly
  // supported; the partial-failure notice covers the uncertainty.
  const handoffsSupported =
    anyHandoffsOk || anyHandoffsFailed || (checked.length > 0 && !anyHandoffsUnsupported)
  return {
    requests: perSession.flatMap((slot) => slot.requests),
    handoffs: perSession.flatMap((slot) => slot.handoffs),
    sessionsChecked,
    sessionsFailed: checked.length - sessionsChecked,
    truncated,
    handoffsSupported,
  }
}

/** One session's outstanding approvals and the three decisions. */
export function registerPermissionRoutes(app: Hono<AppEnv>, backend: ChatBackend): void {
  // Cross-session queue (#73): reads stay unthrottled like every other GET;
  // the queue page polls this one route (shared client-side store).
  app.get("/api/permissions", async (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(await aggregatePendingApprovals(backend))
  })
  app.get("/api/sessions/:id/permissions", async (c) => {
    const requests = await backend.listPermissions(c.req.param("id"))
    return c.json({ requests } satisfies PermissionsResponse)
  })

  app.post("/api/sessions/:id/permissions/:requestID", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = permissionReplyRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    await backend.replyPermission(
      c.req.param("id"),
      c.req.param("requestID"),
      parsed.data.decision,
    )
    return c.json({ ok: true })
  })
}

/**
 * Interactive question forms: the open list and one answer. A null-safe answer
 * record is required; the host decides whether a field was mandatory. The
 * backend maps an unknown form to `not_found` (404) and a form that already
 * left the open state to `conflict` (409).
 */
export function registerFormRoutes(app: Hono<AppEnv>, backend: ChatBackend): void {
  app.get("/api/sessions/:id/forms", async (c) => {
    const forms = await backend.listForms(c.req.param("id"))
    return c.json({ forms } satisfies FormsResponse)
  })

  app.post("/api/sessions/:id/forms/:formID", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = formReplyRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    await backend.replyForm(c.req.param("id"), c.req.param("formID"), parsed.data.answer)
    return c.json({ ok: true })
  })
}
