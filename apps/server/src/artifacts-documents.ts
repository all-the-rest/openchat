/**
 * Session-guarded document routes. The browser writes here, never to the
 * artifact host: these routes validate the source, create one immutable
 * version and return a signed URL for the resulting content-addressed blob.
 *
 * Fixed error codes and phrases only: neither document bytes nor an id from
 * the request is echoed into an error response or a log line.
 */

import type { Hono } from "hono"
import type {
  ArtifactMeta,
  DocumentConflictResponse,
  DocumentVersionRecord,
  DocumentVersionResponse,
} from "@openchat/contracts"
import { isDocumentID } from "@openchat/contracts/artifacts/document"
import { ArtifactSigner } from "@openchat/contracts/artifacts/sign"
import { currentHansUser } from "@openchat/opencode"
import type { AppEnv } from "./app"
import { artifactsAvailable } from "./artifacts"
import { ArtifactDocumentStore } from "./artifacts-documents-store"
import { ArtifactStore } from "./artifacts-store"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { ARTIFACT_BODY_MAX_BYTES, ARTIFACT_DOCUMENTS_PATH } from "./limits"
import { clientAddress } from "./middleware"
import { ownerStoreNamespace } from "./owner-stores"
import type { FixedWindowThrottle } from "./throttle"

const UNAVAILABLE_MESSAGE = "Artifact storage is not configured"
const TOO_MANY_MESSAGE = "Too many artifacts"
const INVALID_BODY_MESSAGE = "body must be a JSON object"
const INVALID_DOCUMENT_ID_MESSAGE = "Invalid document id"

export interface ArtifactDocumentsRouteDeps {
  config: EnvConfig
  /** Shared artifact store; the legacy routes hold the same instance. */
  store?: ArtifactStore
  /** Injected document store, e.g. one bound to a temporary directory. */
  documentStore?: ArtifactDocumentStore
  /** Save throttle; tests inject a clock-bound instance. */
  createThrottle: FixedWindowThrottle
  /** Injected clock for URL expiry and `createdAt`; tests advance it. */
  now?: () => number
  /** Account that keeps the legacy directory; signed URLs match it. */
  ownerPrincipal?: string
  /** Principal source for the URL namespace; defaults to the request user. */
  principal?: () => string | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** One response shape: lineage record plus the stored blob's signed URL. */
async function versionResponse(
  version: DocumentVersionRecord,
  base: string,
  signer: ArtifactSigner,
  store: ArtifactStore,
  namespace: string,
): Promise<DocumentVersionResponse | null> {
  const meta: ArtifactMeta | null = await store.get(version.contentID)
  if (!meta) return null
  return {
    ...version,
    title: meta.title,
    bytes: meta.bytes,
    ...(meta.mime ? { mime: meta.mime } : {}),
    ...signer.mint(base, version.contentID, namespace),
  }
}

/** Registers the dedicated document surface next to the legacy artifact routes. */
export function registerArtifactDocumentsRoutes(
  app: Hono<AppEnv>,
  deps: ArtifactDocumentsRouteDeps,
): void {
  const { config, createThrottle } = deps
  const artifacts =
    deps.store ?? new ArtifactStore({ dir: config.ARTIFACTS_DIR, now: deps.now })
  const documents =
    deps.documentStore ??
    new ArtifactDocumentStore({ dir: config.ARTIFACTS_DIR, now: deps.now, artifacts })
  // A half-configured surface gets no signer: no signed URL can be minted.
  const signer = artifactsAvailable(config)
    ? new ArtifactSigner({ key: config.ARTIFACT_SIGNING_KEY, now: deps.now })
    : undefined
  const principalOf = deps.principal ?? currentHansUser
  const namespaceOf = (): string =>
    ownerStoreNamespace(deps.ownerPrincipal, principalOf())

  app.post(ARTIFACT_DOCUMENTS_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    if (!signer) return jsonError(c, 503, "artifacts_unavailable", UNAVAILABLE_MESSAGE)

    const address = clientAddress(c, config.TRUST_PROXY)
    const status = createThrottle.check(address)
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

    // Only an accepted write consumes the budget.
    createThrottle.record(address)
    const response = await versionResponse(
      result.version,
      config.ARTIFACT_HOST_URL,
      signer,
      artifacts,
      namespaceOf(),
    )
    if (!response) return jsonError(c, 503, "artifacts_unavailable", UNAVAILABLE_MESSAGE)
    return c.json(response, 201)
  })

  app.get(ARTIFACT_DOCUMENTS_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    if (!signer) {
      const empty: DocumentVersionResponse[] = []
      return c.json(empty)
    }
    const versions = await documents.listDocumentVersions()
    // Additive reload filter: a web session asks only for its own versions.
    // An empty/missing parameter keeps the full list (the dedicated read surface).
    const sessionID = c.req.query("sessionID")
    const visible = sessionID
      ? versions.filter((version) => version.sessionID === sessionID)
      : versions
    const responses = await Promise.all(
      visible.map((version) =>
        versionResponse(version, config.ARTIFACT_HOST_URL, signer, artifacts, namespaceOf()),
      ),
    )
    return c.json(responses.filter((item): item is DocumentVersionResponse => item !== null))
  })

  app.get(`${ARTIFACT_DOCUMENTS_PATH}/:documentID/versions`, async (c) => {
    c.header("Cache-Control", "no-store")
    if (!signer) {
      const empty: DocumentVersionResponse[] = []
      return c.json(empty)
    }
    const documentID = c.req.param("documentID") ?? ""
    if (!isDocumentID(documentID)) {
      return jsonError(c, 400, "artifacts_invalid", INVALID_DOCUMENT_ID_MESSAGE)
    }
    const versions = await documents.readDocumentVersions(documentID)
    const responses = await Promise.all(
      versions.map((version) =>
        versionResponse(version, config.ARTIFACT_HOST_URL, signer, artifacts, namespaceOf()),
      ),
    )
    return c.json(responses.filter((item): item is DocumentVersionResponse => item !== null))
  })
}
