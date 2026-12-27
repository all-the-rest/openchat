import type { Hono } from "hono"
import { EVENT, GOOGLE_CONNECT_STATES } from "@openchat/contracts"
import type {
  ArtifactDocumentSummary,
  BackgroundJob,
  GoogleConnectState,
  PushKind,
} from "@openchat/contracts"
import { isDocumentKind, isPushKind } from "@openchat/contracts"
import { FakeBackend, FakeHostSwitch } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { AppsCache } from "./apps-cache"
import { BODY_TOO_LARGE, INVALID_JSON, jsonError, payloadTooLarge, readJson } from "./http"
import type { FakePushSender } from "./push-sender"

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
  push?: FakePushSender,
): void {
  app.get("/api/__fake/prompt/:id", (c) => {
    c.header("Cache-Control", "no-store")
    return c.json(probe(backend)?.recordedPrompt(c.req.param("id")) ?? null)
  })

  // #96 slice 2: attach one document artifact part to a fake assistant
  // message. The fake has no MCP transport; this drives the same live event a
  // real `openchat_document_write` produces, with BFF-owned bytes and reload.
  app.post("/api/__fake/artifact-part", async (c) => {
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
    const messageID = text(record.messageID)
    const artifactID = text(record.artifactID)
    const title = text(record.title)
    if (!sessionID || !messageID || !artifactID || !title) {
      return jsonError(c, 400, "invalid_request", "sessionID, messageID, artifactID and title are required")
    }
    const raw = record.document
    let document: ArtifactDocumentSummary | undefined
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
      const summary = raw as Record<string, unknown>
      if (
        typeof summary.documentID === "string" && summary.documentID.length > 0 &&
        typeof summary.versionID === "string" && summary.versionID.length > 0 &&
        typeof summary.version === "number" && Number.isSafeInteger(summary.version) && summary.version > 0 &&
        isDocumentKind(summary.kind)
      ) {
        document = {
          documentID: summary.documentID,
          versionID: summary.versionID,
          version: summary.version,
          kind: summary.kind,
        }
      }
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    const part = fake.addArtifactPart(sessionID, messageID, {
      artifactID,
      title,
      ...(typeof record.mime === "string" ? { mime: record.mime } : {}),
      ...(document ? { document } : {}),
    })
    if (!part) return jsonError(c, 400, "invalid_request", "Unknown assistant message")
    return c.json(part, 201)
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
    const state = typeof record.state === "string" &&
      (GOOGLE_CONNECT_STATES as readonly string[]).includes(record.state)
      ? (record.state as GoogleConnectState)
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

  // Deterministic push triggers (#76). Each kind emits the same envelope a real
  // host would, so the notifier's event mapping and preferences are exercised.
  // Ids are fixed: repeated triggers of one kind dedupe in the notifier.
  app.post("/api/__fake/push-trigger", async (c) => {
    c.header("Cache-Control", "no-store")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const record = body !== null && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {}
    if (!isPushKind(record.kind)) {
      return jsonError(c, 400, "invalid_request", "kind must be a supported push kind")
    }
    const fake = probe(backend)
    if (!fake) return jsonError(c, 404, "not_found", "No fake backend is attached")
    const sessionID = "ses_push_fake"
    fake.emitTestEvent(...pushTriggerEvent(record.kind, sessionID))
    return c.json({ ok: true, kind: record.kind })
  })

  // Minimal delivery log: endpoint, kind, path and tag only — never content.
  app.get("/api/__fake/push-sends", (c) => {
    c.header("Cache-Control", "no-store")
    return c.json({ sends: push?.sent ?? [] })
  })

  // Parallel E2E files share this BFF and its fake sender; a test that asserts
  // its own deliveries clears the log first instead of counting foreign events.
  app.delete("/api/__fake/push-sends", (c) => {
    c.header("Cache-Control", "no-store")
    push?.sent.splice(0)
    return c.json({ ok: true })
  })
}

/** Maps a push kind to a host envelope tuple for the fake trigger route. */
function pushTriggerEvent(
  kind: PushKind,
  sessionID: string,
): [string, string, Record<string, unknown>] {
  switch (kind) {
    case "turn.finished":
      return [EVENT.executionSucceeded, sessionID, { sessionID, messageID: "msg_push_fake" }]
    case "turn.failed":
      return [EVENT.executionFailed, sessionID, { sessionID, messageID: "msg_push_fake" }]
    case "automation.finished":
      return [EVENT.automationRunFinished, sessionID, {
        automationId: "aut_push_fake", run: 1, outcome: "success",
      }]
    case "automation.failed":
      return [EVENT.automationRunFinished, sessionID, {
        automationId: "aut_push_fake_failed", run: 1, outcome: "failed",
      }]
    case "permission.requested":
      return [EVENT.permissionAsked, sessionID, {
        sessionID, id: "per_push_fake", tool: "fake", action: "fake",
      }]
    default:
      throw new Error("unsupported push kind")
  }
}
