import { isArtifactId } from "@openchat/contracts/artifacts/id"
import { isVersionID } from "@openchat/contracts/artifacts/document"
import type {
  ArtifactDocumentWriteReceipt,
  ArtifactInternalCreateRequest,
  ArtifactWriteReceipt,
} from "@openchat/contracts"

/**
 * The one HTTP call the tool makes: `POST /internal/artifacts` on the BFF with
 * the shared bearer token. Fixed error mapping, no redirect and no upstream
 * text: the model gets a short instruction, never a paragraph from the BFF.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface BffOptions {
  /** Base URL of the BFF, e.g. `http://127.0.0.1:8787`. */
  bffUrl: string
  /** `ARTIFACT_INTERNAL_TOKEN`, shared with the BFF. Never logged. */
  token: string
  /** Injected for tests; defaults to `globalThis.fetch`. */
  fetch?: FetchLike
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
    response = await fetchImpl(readUrl(options.bffUrl, artifactID), {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      headers: {
        accept: "text/html",
        authorization: `Bearer ${options.token}`,
      },
    })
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
    response = await fetchImpl(writeUrl(options.bffUrl), {
      method: "POST",
      // Never follow a redirect: the write target is fixed, and a redirect
      // would move the bearer token to wherever the answer points.
      redirect: "manual",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${options.token}`,
      },
      body: JSON.stringify(body),
    })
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
    response = await fetchImpl(documentWriteUrl(options.bffUrl), {
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${options.token}`,
      },
      body: JSON.stringify(body),
    })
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
