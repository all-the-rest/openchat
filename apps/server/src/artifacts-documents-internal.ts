/**
 * `POST /internal/artifacts/documents`: the agent's document authoring path.
 *
 * It uses the same bearer token, document store and validation as the browser
 * routes, but it is not under `/api/*` (the caller is a process next to
 * OpenCode, not a browser session). It has its own write budget. On an
 * accepted write with provenance it publishes one live artifact part event;
 * refusals are silent and consume no budget.
 */

import { randomUUID } from "node:crypto"
import type { Hono } from "hono"
import type {
  ArtifactDocumentWriteReceipt,
  ArtifactMeta,
  DocumentConflictResponse,
  EventEnvelope,
} from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import type { ArtifactDocumentSummary, DocumentKind } from "@openchat/contracts/artifacts/document"
import type { AppEnv } from "./app"
import { artifactsAvailable } from "./artifacts"
import { bearerMatches } from "./artifacts-internal"
import { ArtifactDocumentStore } from "./artifacts-documents-store"
import { documentMime } from "./artifacts-documents-store"
import { ArtifactStore } from "./artifacts-store"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { ARTIFACT_BODY_MAX_BYTES, INTERNAL_ARTIFACT_DOCUMENTS_PATH } from "./limits"
import { clientAddress } from "./middleware"
import { FixedWindowThrottle } from "./throttle"
import { ARTIFACT_CREATE_LIMIT, ARTIFACT_CREATE_WINDOW_MS } from "./artifacts"

const UNAVAILABLE_MESSAGE = "Artifact storage is not configured"
const TOO_MANY_MESSAGE = "Too many artifacts"
const INVALID_BODY_MESSAGE = "body must be a JSON object"

export interface ArtifactDocumentsInternalDeps {
  config: EnvConfig
  /** Server-owned stream; a successful document write publishes one part. */
  events?: { emit?(event: EventEnvelope): void }
  store?: ArtifactStore
  documentStore?: ArtifactDocumentStore
  /** Separate throttle from the browser and legacy internal write routes. */
  throttle?: FixedWindowThrottle
  now?: () => number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasJsonContentType(header: string | undefined): boolean {
  const type = header ?? ""
  return type.split(";")[0]?.trim().toLowerCase() === "application/json"
}

export function registerArtifactDocumentsInternalRoute(
  app: Hono<AppEnv>,
  deps: ArtifactDocumentsInternalDeps,
): void {
  const { config } = deps
  const artifacts = deps.store ?? new ArtifactStore({ dir: config.ARTIFACTS_DIR, now: deps.now })
  const documents =
    deps.documentStore ??
    new ArtifactDocumentStore({ dir: config.ARTIFACTS_DIR, now: deps.now, artifacts })
  const throttle =
    deps.throttle ??
    new FixedWindowThrottle({
      limit: ARTIFACT_CREATE_LIMIT,
      windowMs: ARTIFACT_CREATE_WINDOW_MS,
    })
  const token = config.ARTIFACT_INTERNAL_TOKEN
  const now = deps.now ?? (() => Date.now())

  app.post(INTERNAL_ARTIFACT_DOCUMENTS_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    if (!artifactsAvailable(config) || token.length === 0) {
      return jsonError(c, 503, "artifacts_unavailable", UNAVAILABLE_MESSAGE)
    }
    // Authentication runs before the budget: a wrong token cannot exhaust the
    // writes the authoring tool needs, and no token value is ever echoed.
    if (!bearerMatches(c.req.header("authorization"), token)) {
      return jsonError(c, 401, "unauthorized", "Authentication required")
    }
    if (!hasJsonContentType(c.req.header("content-type"))) {
      return jsonError(c, 415, "unsupported_media_type", "Content-Type must be application/json")
    }

    const address = clientAddress(c, config.TRUST_PROXY)
    const status = throttle.check(address)
    if (status.limited) {
      c.header("Retry-After", String(status.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", TOO_MANY_MESSAGE)
    }

    const body = await readJson(c, ARTIFACT_BODY_MAX_BYTES)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c, ARTIFACT_BODY_MAX_BYTES)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "artifacts_invalid", INVALID_BODY_MESSAGE)
    }
    const draft = isRecord(body) ? body : {}
    const result = await documents.createDocumentVersion({
      title: draft.title,
      kind: draft.kind,
      content: draft.content,
      documentID: draft.documentID,
      parentVersionID: draft.parentVersionID,
      sessionID: draft.sessionID,
      messageID: draft.messageID,
    })
    if (!result.ok) {
      if (result.code === "artifact_conflict") {
        // Same structured shape as the browser route: the agent can read the
        // current head, retry with it and never needs document content echoed.
        const conflict: DocumentConflictResponse = {
          error: { code: "artifact_conflict", message: result.reason },
          current: result.current,
          parent: result.parent,
          parentVersionID:
            typeof draft.parentVersionID === "string" ? draft.parentVersionID : null,
        }
        return c.json(conflict, 409)
      }
      return jsonError(c, 400, "artifacts_invalid", result.reason)
    }

    // Only an accepted write consumes the budget and emits a receipt.
    throttle.record(address)
    const { version, artifact } = result
    const document: ArtifactDocumentSummary = {
      documentID: version.documentID,
      versionID: version.versionID,
      version: version.version,
      kind: version.kind,
    }
    const receipt: ArtifactDocumentWriteReceipt = {
      artifactID: version.contentID,
      title: (artifact as ArtifactMeta).title,
      bytes: (artifact as ArtifactMeta).bytes,
      document,
    }
    if (typeof version.sessionID === "string" && typeof version.messageID === "string") {
      const data: Record<string, unknown> = {
        sessionID: version.sessionID,
        messageID: version.messageID,
        partID: `artifact-${version.versionID}`,
        artifactID: version.contentID,
        title: receipt.title,
        mime: documentMime(version.kind as DocumentKind),
        document,
      }
      deps.events?.emit?.({
        id: `evt-${randomUUID()}`,
        created: now(),
        type: EVENT.artifact,
        data,
      })
    }
    return c.json(receipt, 201)
  })
}
