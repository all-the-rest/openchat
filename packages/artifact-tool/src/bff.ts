import {
  INTERNAL_PRINCIPAL_SCOPES,
  internalPrincipalHeaders,
  type InternalPrincipal,
} from "@openchat/contracts/internal-principal"
import { isArtifactId } from "@openchat/contracts/artifacts/id"
import { isDocumentID, isVersionID, type DocumentKind } from "@openchat/contracts/artifacts/document"
import {
  ARTIFACT_MAX_BYTES,
  type ArtifactDocumentWriteReceipt,
  type ArtifactInternalCreateRequest,
  type ArtifactWriteReceipt,
} from "@openchat/contracts"

/** The BFF calls: fixed error mapping, no redirect, no upstream text. */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface BffOptions {
  /** Base URL of the BFF, e.g. `http://127.0.0.1:8787`. */
  bffUrl: string
  /** `ARTIFACT_INTERNAL_TOKEN`, shared with the BFF. Never logged. */
  token: string
  /** Verified end-user principal for this call (#97); absent in stdio mode. */
  principal?: InternalPrincipal
  /** Injected for tests; defaults to `globalThis.fetch`. */
  fetch?: FetchLike
}

/** Route scope of this sidecar's principal envelope (must match the BFF). */
export const ARTIFACT_PRINCIPAL_SCOPE = INTERNAL_PRINCIPAL_SCOPES.artifacts

/** One request init for every BFF call: bearer auth plus, when verified, the
 * signed principal envelope (#97). No redirect: the bearer never travels. */
function requestInit(
  options: BffOptions,
  method: "GET" | "POST",
  accept: string,
  body?: unknown,
): RequestInit {
  return {
    method,
    redirect: "manual",
    credentials: "omit",
    headers: {
      accept,
      authorization: `Bearer ${options.token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(options.principal
        ? internalPrincipalHeaders(options.token, ARTIFACT_PRINCIPAL_SCOPE, options.principal)
        : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }
}

export type PostResult =
  | { ok: true; receipt: ArtifactWriteReceipt }
  | { ok: false; error: string }

const WRITE_PATH = "/internal/artifacts"
const DOCUMENT_WRITE_PATH = "/internal/artifacts/documents"
const CONFLICT =
  "conflict: the base version is stale; read the current version and retry at most twice"
const UNREACHABLE = "unreachable: the BFF did not answer; check OPENCHAT_BFF_URL"
const UNEXPECTED_BODY = "internal: the BFF answered an unexpected body"
const REDIRECTED = "internal: the BFF redirected the write"
const READ_REDIRECTED = "internal: the BFF redirected the read"
const UNKNOWN_ARTIFACT = "not_found: the artifact does not exist"
const UNAUTHORIZED =
  "internal: the BFF rejected ARTIFACT_INTERNAL_TOKEN; the tool and the BFF must share the same value"

/**
 * Status-only mapping. A 400 from the BFF means the compiled document failed
 * the store rules, which the model cannot repair by editing its app; it is an
 * internal fault, not a user error.
 */
export function statusError(status: number): string {
  switch (status) {
    case 400:
      return "internal: the BFF rejected the compiled document"
    case 401:
    case 403:
      return UNAUTHORIZED
    case 413:
      return "size: the compiled document exceeds the BFF body limit"
    case 415:
      return "internal: the BFF refused the request media type"
    case 429:
      return "busy: the artifact write budget is exhausted; retry in a minute"
    case 503:
      return "unavailable: the BFF has no artifact storage configured"
    default:
      return `internal: the BFF answered ${status}`
  }
}

function isReceipt(value: unknown): value is ArtifactWriteReceipt {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.artifactID === "string" &&
    record.artifactID.length > 0 &&
    typeof record.title === "string" &&
    typeof record.bytes === "number" &&
    Number.isSafeInteger(record.bytes) &&
    record.bytes >= 0
  )
}

export function writeUrl(bffUrl: string): string {
  return `${bffUrl.replace(/\/+$/, "")}${WRITE_PATH}`
}

export function readUrl(bffUrl: string, artifactID: string): string {
  return `${bffUrl.replace(/\/+$/, "")}${WRITE_PATH}/${artifactID}`
}

export type ReadDocumentResult =
  | { ok: true; html: string }
  | { ok: false; error: string }

/**
 * The tool's read half: the stored HTML of one artifact, fetched with the same
 * bearer token and redirect refusal as the write. The public download route is
 * session-authenticated; the internal route exists so a process next to
 * OpenCode can read an artifact it produced without a browser cookie.
 */
export async function getDocument(
  options: BffOptions,
  artifactID: string,
): Promise<ReadDocumentResult> {
  if (!isArtifactId(artifactID)) return { ok: false, error: UNKNOWN_ARTIFACT }
  const fetchImpl = options.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(
      readUrl(options.bffUrl, artifactID),
      requestInit(options, "GET", "text/html"),
    )
  } catch {
    return { ok: false, error: UNREACHABLE }
  }

  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: READ_REDIRECTED }
  }
  if (response.status === 404) return { ok: false, error: UNKNOWN_ARTIFACT }
  if (response.status !== 200) return { ok: false, error: statusError(response.status) }

  try {
    const html = await response.text()
    if (html.length === 0) return { ok: false, error: UNEXPECTED_BODY }
    return { ok: true, html }
  } catch {
    return { ok: false, error: UNEXPECTED_BODY }
  }
}

export async function postDocument(
  options: BffOptions,
  body: ArtifactInternalCreateRequest,
): Promise<PostResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(
      writeUrl(options.bffUrl),
      requestInit(options, "POST", "application/json", body),
    )
  } catch {
    return { ok: false, error: UNREACHABLE }
  }

  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: REDIRECTED }
  }
  if (response.status !== 201) {
    return { ok: false, error: statusError(response.status) }
  }

  let parsed: unknown
  try {
    parsed = (await response.json()) as unknown
  } catch {
    return { ok: false, error: UNEXPECTED_BODY }
  }
  if (!isReceipt(parsed)) return { ok: false, error: UNEXPECTED_BODY }
  return { ok: true, receipt: parsed }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * A conflict answer carries both sides; only the opaque current version id is
 * useful to the agent. Everything else in the body stays unread: no document
 * text, title, token or BFF phrase is ever forwarded.
 */
function conflictVersionID(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined
  const current = body.current
  if (!isRecord(current)) return undefined
  const versionID = current.versionID
  return isVersionID(versionID) ? versionID : undefined
}

/** Maps the status and, for a conflict, the structured current head only. */
export function documentStatusError(status: number, body?: unknown): string {
  if (status === 400) return "invalid: the document failed validation"
  if (status === 409) {
    const current = conflictVersionID(body)
    return current ? `${CONFLICT}; current version is ${current}` : CONFLICT
  }
  return statusError(status)
}

export function documentWriteUrl(bffUrl: string): string {
  return `${bffUrl.replace(/\/+$/, "")}${DOCUMENT_WRITE_PATH}`
}

function isDocumentReceipt(value: unknown): value is ArtifactDocumentWriteReceipt {
  if (!isReceipt(value)) return false
  const record = value as unknown as Record<string, unknown>
  const document = record.document
  if (document === null || typeof document !== "object") return false
  const summary = document as Record<string, unknown>
  return (
    typeof summary.documentID === "string" &&
    summary.documentID.length > 0 &&
    typeof summary.versionID === "string" &&
    summary.versionID.length > 0 &&
    Number.isSafeInteger(summary.version) &&
    (summary.version as number) > 0 &&
    ["html-email", "markdown", "text"].includes(String(summary.kind))
  )
}

export type DocumentPostResult =
  | { ok: true; receipt: ArtifactDocumentWriteReceipt }
  | { ok: false; error: string }

/**
 * The document write half: one redirect-free POST with the same bearer token,
 * fixed errors and a receipt that carries no signed URL or document bytes.
 */
export async function postDocumentVersion(
  options: BffOptions,
  body: {
    title: string
    kind: "html-email" | "markdown" | "text"
    content: string
    documentID?: string
    parentVersionID?: string
    sessionID?: string
    messageID?: string
  },
): Promise<DocumentPostResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(
      documentWriteUrl(options.bffUrl),
      requestInit(options, "POST", "application/json", body),
    )
  } catch {
    return { ok: false, error: UNREACHABLE }
  }
  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: REDIRECTED }
  }
  if (response.status !== 201) {
    let body: unknown
    if (response.status === 409) {
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
    }
    return { ok: false, error: documentStatusError(response.status, body) }
  }
  let parsed: unknown
  try {
    parsed = (await response.json()) as unknown
  } catch {
    return { ok: false, error: UNEXPECTED_BODY }
  }
  if (!isDocumentReceipt(parsed)) return { ok: false, error: UNEXPECTED_BODY }
  return { ok: true, receipt: parsed }
}

/** One version's source plus the lineage position, as the read route returns it. */
export interface DocumentSource {
  documentID: string
  versionID: string
  version: number
  parentVersionID?: string
  kind: DocumentKind
  title: string
  contentID: string
  bytes: number
  mime?: string
  content: string
  head: { versionID: string; version: number }
}

export type DocumentReadResult =
  | { ok: true; source: DocumentSource }
  | { ok: false; error: string }

const UNKNOWN_DOCUMENT = "not_found: the document does not exist"
const UNKNOWN_VERSION = "not_found: the version does not exist"
const OVERSIZED = `size: the document exceeds ${ARTIFACT_MAX_BYTES} bytes`

export function documentReadUrl(
  bffUrl: string,
  documentID: string,
  version?: number,
): string {
  const base = `${bffUrl.replace(/\/+$/, "")}${DOCUMENT_WRITE_PATH}/${encodeURIComponent(documentID)}`
  return version === undefined ? base : `${base}?version=${version}`
}

function isDocumentSource(value: unknown): value is DocumentSource {
  if (!isRecord(value)) return false
  if (!isDocumentID(value.documentID) || !isVersionID(value.versionID)) return false
  if (!Number.isSafeInteger(value.version) || (value.version as number) < 1) return false
  if (!["html-email", "markdown", "text"].includes(String(value.kind))) return false
  if (typeof value.title !== "string" || typeof value.content !== "string") return false
  if (typeof value.contentID !== "string" || !isArtifactId(value.contentID)) return false
  if (!Number.isSafeInteger(value.bytes) || (value.bytes as number) < 0) return false
  const head = value.head
  return (
    isRecord(head) &&
    isVersionID(head.versionID) &&
    Number.isSafeInteger(head.version) &&
    (head.version as number) > 0
  )
}

/**
 * The document read half: one redirect-free GET with the same bearer token.
 * Only the fixed error code of a 404 body is read; no BFF phrase, title or
 * source ever reaches the model through an error.
 */
export async function getDocumentVersion(
  options: BffOptions,
  documentID: string,
  version?: number,
): Promise<DocumentReadResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(
      documentReadUrl(options.bffUrl, documentID, version),
      requestInit(options, "GET", "application/json"),
    )
  } catch {
    return { ok: false, error: UNREACHABLE }
  }
  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: READ_REDIRECTED }
  }
  if (response.status === 404) {
    let code: unknown
    try {
      const body: unknown = await response.json()
      code = isRecord(body) && isRecord(body.error) ? body.error.code : undefined
    } catch {
      code = undefined
    }
    return { ok: false, error: code === "version_unknown" ? UNKNOWN_VERSION : UNKNOWN_DOCUMENT }
  }
  if (response.status !== 200) {
    // Read-path phrasing: the shared mapping names the write path.
    if (response.status === 400) {
      return { ok: false, error: "internal: the BFF rejected the document read request" }
    }
    if (response.status === 413) {
      return { ok: false, error: "size: the stored document exceeds the BFF body limit" }
    }
    return { ok: false, error: statusError(response.status) }
  }
  let parsed: unknown
  try {
    parsed = (await response.json()) as unknown
  } catch {
    return { ok: false, error: UNEXPECTED_BODY }
  }
  if (!isDocumentSource(parsed)) return { ok: false, error: UNEXPECTED_BODY }
  if (new TextEncoder().encode(parsed.content).byteLength > ARTIFACT_MAX_BYTES) {
    return { ok: false, error: OVERSIZED }
  }
  return { ok: true, source: parsed }
}
