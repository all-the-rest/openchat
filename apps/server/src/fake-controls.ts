import type { Hono } from "hono"
import type { BackgroundJob } from "@openchat/contracts"
import { FakeBackend, FakeHostSwitch } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { AppsCache } from "./apps-cache"
import { BODY_TOO_LARGE, INVALID_JSON, jsonError, payloadTooLarge, readJson } from "./http"

/**
 * Fake-mode browser test hooks, mounted only when `BACKEND_MODE=fake` alongside
 * the host outage switch. They let an E2E assert what the host recorded and
 * raise an approval without a real tool-using agent. No live BFF has these
 * routes, and the same authentication guard covers them.
 */
function probe(backend: ChatBackend): FakeBackend | null {
  if (backend instanceof FakeBackend) return backend
  if (backend instanceof FakeHostSwitch && backend.inner instanceof FakeBackend) {
    return backend.inner
  }
  return null
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null
}

export function registerFakeControlsRoutes(
  app: Hono<AppEnv>,
  backend: ChatBackend,
  cache?: AppsCache,
): void {
  app.get("/api/__fake/prompt/:id", (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(probe(backend)?.recordedPrompt(c.req.param("id")) ?? null)
  })

  app.get("/api/__fake/compactions/:id", (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(probe(backend)?.compactionRecord(c.req.param("id")) ?? null)
  })

  app.post("/api/__fake/compaction-failure", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    const sessionID = text(record.sessionID)
    if (!sessionID) return jsonError(c, 400, "invalid_request", "sessionID is required")
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    const times = typeof record.times === "number" ? record.times : 1
    fake.failNextCompaction(sessionID, times)
    return c.json(fake.compactionRecord(sessionID))
  })

  // Metadata only: the key's value is never part of the fake's record.
  app.get("/api/__fake/providers", (c) => {
    c.header("Cache-Control", "no-store")
    const fake = probe(backend)
    if (!fake) return c.json({ connects: [], oauthStarts: 0, oauthCancels: 0 })
    return c.json(fake.recordedProviders())
  })

  app.post("/api/__fake/permission", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    const sessionID = text(record.sessionID)
    const tool = text(record.tool)
    const action = text(record.action)
    if (!sessionID || !tool || !action) {
      return jsonError(c, 400, "invalid_request", "sessionID, tool and action are required")
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    return c.json(await fake.askPermission(sessionID, tool, action))
  })

  // Google connect seed for /apps E2E (#87, fake mode only): drive the
  // status (needs_auth entry) and the operator sidecar rows on/off.
  app.post("/api/__fake/google", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    const states = ["disconnected", "connected", "needs_auth"]
    const state = typeof record.state === "string" && states.includes(record.state)
      ? (record.state as "disconnected" | "connected" | "needs_auth")
      : undefined
    const sidecars = typeof record.sidecars === "boolean" ? record.sidecars : undefined
    if (state === undefined && sidecars === undefined) {
      return jsonError(c, 400, "invalid_request", "state or sidecars is required")
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    if (sidecars !== undefined) fake.setGoogleSidecarsForTest(sidecars)
    // The seeded rows must be visible on the next /apps read, not after the
    // snapshot cache's TTL: control writes invalidate like real actions do.
    cache?.invalidate()
    return c.json(state === undefined ? await fake.googleStatus() : fake.setGoogleStateForTest(state))
  })

  // Deterministic long transcript for #92 measurement/windowing E2E: appends
  // complete fixture messages to one existing chat (fake mode only).
  app.post("/api/__fake/transcript", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    const sessionID = text(record.sessionID)
    const count = record.count
    if (
      !sessionID || sessionID.length > 256 ||
      typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 500
    ) {
      return jsonError(c, 400, "invalid_request", "sessionID and count (1-500) are required")
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    try {
      return c.json({ ok: true, count: fake.seedTranscript(sessionID, count) })
    } catch {
      return jsonError(c, 404, "not_found", "Unknown session")
    }
  })

  // Deterministic job row for Activity E2E (fake mode only): the body is one
  // contract job; unknown shapes are rejected before touching the store.
  app.post("/api/__fake/job", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    const kinds = ["shell", "subagent", "image"]
    const statuses = ["running", "completed", "error", "cancelled"]
    const id = text(record.id)
    const sessionID = text(record.sessionID)
    const kind = typeof record.kind === "string" && kinds.includes(record.kind) ? record.kind : null
    const status = typeof record.status === "string" && statuses.includes(record.status)
      ? record.status
      : null
    const started = typeof record.started === "number" && Number.isFinite(record.started)
      ? record.started
      : null
    const finished = typeof record.finished === "number" && Number.isFinite(record.finished)
      ? record.finished
      : undefined
    const bounded = (value: string | null): value is string =>
      value !== null && value.length <= 256
    if (
      !bounded(id) || !bounded(sessionID) || !kind || !status || started === null || started < 0 ||
      (finished !== undefined && (finished < 0 || (started !== null && finished < started))) ||
      (text(record.title) !== null && !bounded(text(record.title))) ||
      (text(record.childSessionID) !== null && !bounded(text(record.childSessionID)))
    ) {
      return jsonError(c, 400, "invalid_request", "id, sessionID, kind, status and started are required and must be in range")
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    const job: BackgroundJob = {
      id,
      sessionID,
      kind: kind as BackgroundJob["kind"],
      status: status as BackgroundJob["status"],
      started,
      ...(text(record.title) ? { title: text(record.title) as string } : {}),
      ...(typeof record.finished === "number" && Number.isFinite(record.finished)
        ? { finished: record.finished }
        : {}),
      ...(text(record.childSessionID) ? { childSessionID: text(record.childSessionID) as string } : {}),
    }
    return c.json(fake.seedJob(job), 201)
  })
}
