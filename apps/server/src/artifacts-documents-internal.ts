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
import { ARTIFACT_MAX_BYTES, EVENT } from "@openchat/contracts"
import { INTERNAL_PRINCIPAL_SCOPES } from "@openchat/contracts/internal-principal"
import type {
  ArtifactDocumentSourceResponse,
  ArtifactDocumentSummary,
  DocumentKind,
} from "@openchat/contracts/artifacts/document"
import { isDocumentID } from "@openchat/contracts/artifacts/document"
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
import {
  ownsSession,
  readInternalPrincipal,
  runAsPrincipal,
  PRINCIPAL_FOREIGN_SESSION_MESSAGE,
} from "./internal-principal"
import type { PrincipalAccounts, PrincipalOwners } from "./internal-principal"

const UNAVAILABLE_MESSAGE = "Artifact storage is not configured"
const TOO_MANY_MESSAGE = "Too many artifacts"
const INVALID_BODY_MESSAGE = "body must be a JSON object"
const UNKNOWN_DOCUMENT_MESSAGE = "Document not found"
const UNKNOWN_VERSION_MESSAGE = "Version not found"
const INVALID_VERSION_MESSAGE = "version must be a positive integer"
const OVERSIZED_MESSAGE = "The stored document exceeds the size limit"

export interface ArtifactDocumentsInternalDeps {
  config: EnvConfig
  /**
   * Server-owned stream; a successful document write publishes one part to
   * the principal that owns the session. This route carries no identity
   * context, so it never emits to a principal directly.
   */
  events?: { emitForSession?(event: EventEnvelope): void }
  store?: ArtifactStore
  documentStore?: ArtifactDocumentStore
  /** Separate throttle from the browser and legacy internal write routes. */
  throttle?: FixedWindowThrottle
  now?: () => number
  /** Session → principal registry for the asserted principal's session. */
  sessionOwners?: PrincipalOwners
  /** Account lookup for an asserted principal. */
  accounts?: PrincipalAccounts
  /** Injected clock for the principal's timestamp window. */
  principalNow?: () => number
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
    const decision = readInternalPrincipal((name) => c.req.header(name), {
      config,
      token,
      scope: INTERNAL_PRINCIPAL_SCOPES.artifacts,
      accounts: deps.accounts,
      now: deps.principalNow,
    })
    if (!decision.ok) return jsonError(c, decision.status, decision.code, decision.message)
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
    const sessionID = typeof draft.sessionID === "string" ? draft.sessionID : undefined
    // The session named in the body must be the asserted principal's: the
    // store is already principal-scoped, the receipt and chat files are not.
    if (decision.principal && !ownsSession(deps.sessionOwners, sessionID, decision.principal)) {
      return jsonError(c, 403, "principal_mismatch", PRINCIPAL_FOREIGN_SESSION_MESSAGE)
    }
    const result = await runAsPrincipal(decision.principal, () =>
      documents.createDocumentVersion({
        title: draft.title,
        kind: draft.kind,
        content: draft.content,
        documentID: draft.documentID,
        parentVersionID: draft.parentVersionID,
        sessionID: draft.sessionID,
        messageID: draft.messageID,
      }),
    )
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
      // The session owner's hub is resolved from the session id: this route
      // has a bearer token, not a Hans identity.
      deps.events?.emitForSession?.({
        id: `evt-${randomUUID()}`,
        created: now(),
        type: EVENT.artifact,
        data,
      })
    }
    return c.json(receipt, 201)
  })

  /**
   * The read half of the authoring tool: one version's source plus its lineage
   * position. `version` selects a 1-based version; omitted, the head is read.
   * It shares the write route's bearer check and store, and has no throttle:
   * the budget belongs to writes.
   */
  app.get(`${INTERNAL_ARTIFACT_DOCUMENTS_PATH}/:documentID`, async (c) => {
    c.header("Cache-Control", "no-store")
    if (!artifactsAvailable(config) || token.length === 0) {
      return jsonError(c, 503, "artifacts_unavailable", UNAVAILABLE_MESSAGE)
    }
    if (!bearerMatches(c.req.header("authorization"), token)) {
      return jsonError(c, 401, "unauthorized", "Authentication required")
    }
    const decision = readInternalPrincipal((name) => c.req.header(name), {
      config,
      token,
      scope: INTERNAL_PRINCIPAL_SCOPES.artifacts,
      accounts: deps.accounts,
      now: deps.principalNow,
    })
    if (!decision.ok) return jsonError(c, decision.status, decision.code, decision.message)

    const documentID = c.req.param("documentID") ?? ""
    if (!isDocumentID(documentID)) {
      return jsonError(c, 404, "document_unknown", UNKNOWN_DOCUMENT_MESSAGE)
    }
    const rawVersion = c.req.query("version")
    let requested: number | undefined
    if (rawVersion !== undefined) {
      const parsed = /^\d+$/.test(rawVersion) ? Number(rawVersion) : Number.NaN
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return jsonError(c, 400, "artifacts_invalid", INVALID_VERSION_MESSAGE)
      }
      requested = parsed
    }

    const records = await runAsPrincipal(decision.principal, () =>
      documents.readDocumentVersions(documentID),
    )
    const head = records[0] ?? null
    if (!head) return jsonError(c, 404, "document_unknown", UNKNOWN_DOCUMENT_MESSAGE)
    const selected = requested === undefined
      ? head
      : records.find((record) => record.version === requested) ?? null
    if (!selected) return jsonError(c, 404, "version_unknown", UNKNOWN_VERSION_MESSAGE)

    const meta = await runAsPrincipal(decision.principal, () => artifacts.get(selected.contentID))
    const bytes = await runAsPrincipal(decision.principal, () => artifacts.read(selected.contentID))
    if (!meta || !bytes) {
      return jsonError(c, 404, "document_unknown", UNKNOWN_DOCUMENT_MESSAGE)
    }
    // Every version passed the 1 MiB validator; a larger blob from outside
    // that path is refused instead of being streamed back.
    if (bytes.byteLength > ARTIFACT_MAX_BYTES) {
      return jsonError(c, 413, "payload_too_large", OVERSIZED_MESSAGE)
    }
    const response: ArtifactDocumentSourceResponse = {
      documentID: selected.documentID,
      versionID: selected.versionID,
      version: selected.version,
      ...(selected.parentVersionID ? { parentVersionID: selected.parentVersionID } : {}),
      kind: selected.kind,
      title: meta.title,
      contentID: selected.contentID,
      bytes: meta.bytes,
      ...(meta.mime ? { mime: meta.mime } : {}),
      content: bytes.toString("utf8"),
      head: { versionID: head.versionID, version: head.version },
    }
    return c.json(response)
  })
}
