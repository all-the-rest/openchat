import type { DocumentsInternalRequest, DocumentsInternalResult } from "@openchat/contracts"
import {
  INTERNAL_PRINCIPAL_SCOPES,
  internalPrincipalHeaders,
  type InternalPrincipal,
} from "@openchat/contracts/internal-principal"

/**
 * The one HTTP call the tool makes: `POST /internal/documents` on the BFF with
 * the shared bearer token. Fixed error mapping, no redirect and no upstream
 * text: the model gets a short code/message line, never a paragraph from the
 * BFF or a fragment of an HTML error page. The body names one operation plus
 * the chat-relative template path; this process holds no service token and
 * never sees a template's bytes.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export interface BffOptions {
  /** Base URL of the BFF, e.g. `http://127.0.0.1:8787`. */
  bffUrl: string
  /** `DOCUMENTS_INTERNAL_TOKEN`, shared with the BFF. Never logged. */
  token: string
  /** Verified end-user principal for this call (#97); absent in stdio mode. */
  principal?: InternalPrincipal
  /** Injected for tests; defaults to `globalThis.fetch`. */
  fetch?: FetchLike
}

/** Route scope of this sidecar's principal envelope (must match the BFF). */
export const DOCUMENTS_PRINCIPAL_SCOPE = INTERNAL_PRINCIPAL_SCOPES.documents

export type PostResult =
  | { ok: true; result: DocumentsInternalResult }
  | { ok: false; error: string }

const DOCUMENTS_PATH = "/internal/documents"
const UNREACHABLE = "unreachable: the BFF did not answer; check OPENCHAT_BFF_URL"
const UNEXPECTED_BODY = "internal: the BFF answered an unexpected body"
const REDIRECTED = "internal: the BFF redirected the documents call"
const UNAUTHORIZED =
  "internal: the BFF rejected DOCUMENTS_INTERNAL_TOKEN; the tool and the BFF must share the same value"

/** Status-only mapping. No upstream body is ever read into the error. */
export function statusError(status: number): string {
  switch (status) {
    case 400:
      return "input: the BFF rejected the documents operation"
    case 401:
    case 403:
      return UNAUTHORIZED
    case 413:
      return "size: the documents operation exceeds the BFF body limit"
    case 415:
      return "internal: the BFF refused the request media type"
    case 429:
      return "busy: the documents operation budget is exhausted; retry in a minute"
    case 503:
      return "unavailable: the BFF has no documents service configured"
    default:
      return `internal: the BFF answered ${status}`
  }
}

export function documentsUrl(bffUrl: string): string {
  return `${bffUrl.replace(/\/+$/, "")}${DOCUMENTS_PATH}`
}

function isResult(value: unknown): value is DocumentsInternalResult {
  return typeof value === "object" && value !== null && typeof (value as { ok?: unknown }).ok === "boolean"
}

/** POST one documents operation through the BFF. No filesystem, no logging. */
export async function postDocuments(
  options: BffOptions,
  request: DocumentsInternalRequest,
): Promise<PostResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(documentsUrl(options.bffUrl), {
      method: "POST",
      // Never follow a redirect: the target is fixed, and a redirect would
      // move the bearer token to wherever the answer points.
      redirect: "manual",
      credentials: "omit",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${options.token}`,
        ...(options.principal
          ? internalPrincipalHeaders(options.token, DOCUMENTS_PRINCIPAL_SCOPE, options.principal)
          : {}),
      },
      body: JSON.stringify(request),
    })
  } catch {
    return { ok: false, error: UNREACHABLE }
  }

  if (response.status >= 300 && response.status < 400) {
    return { ok: false, error: REDIRECTED }
  }
  if (response.status < 200 || response.status >= 300) {
    if ((request.op === "html_pdf" || request.op === "list_assets") && response.status === 403) {
      return { ok: false, error: "sessionID: HTML PDF requires an authenticated current chat that exists and belongs to the caller" }
    }
    return { ok: false, error: statusError(response.status) }
  }

  let parsed: unknown
  try {
    parsed = (await response.json()) as unknown
  } catch {
    return { ok: false, error: UNEXPECTED_BODY }
  }
  if (!isResult(parsed)) return { ok: false, error: UNEXPECTED_BODY }
  return { ok: true, result: parsed }
}
