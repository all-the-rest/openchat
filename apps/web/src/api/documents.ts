import type {
  DocumentConflictResponse,
  DocumentKind,
  DocumentVersionRecord,
  DocumentVersionResponse,
} from "@openchat/contracts"

/**
 * Durable document reads and the owner's save-back. A separate module keeps
 * `api/client.ts` inside the file-length gate. The reads are additive and
 * best-effort: a failed reload must neither blank the transcript nor mark the
 * app offline, so they use a plain same-origin fetch and return an empty list
 * instead of the shared transport (whose failure hook feeds the offline
 * banner).
 *
 * `saveVersion` is the one write here. The shared transport throws an
 * `ApiError` and drops the response body, but a stale save must keep the
 * structured 409 (current and parent versions) so the editor can offer "load
 * current version" and "save on top". The raw response is therefore read
 * locally; the request shape is the one `request()` sends.
 */

/** Body of the owner save: one complete document source and its base. */
export interface DocumentSaveRequest {
  title: string
  kind: DocumentKind
  content: string
  documentID: string
  /** The base version; must be the lineage head or the save is a conflict. */
  parentVersionID: string
  /** Owner provenance only: a browser save never names a message. */
  sessionID: string
}

export type DocumentSaveResult =
  | { ok: true; version: DocumentVersionResponse }
  | { ok: false; reason: "conflict"; conflict: DocumentConflictResponse }
  | { ok: false; reason: "invalid" | "failed" }

export interface DocumentEndpoints {
  listVersions(sessionID: string): Promise<DocumentVersionResponse[]>
  listDocumentVersions(documentID: string): Promise<DocumentVersionResponse[]>
  saveVersion(draft: DocumentSaveRequest): Promise<DocumentSaveResult>
}

const DOCUMENTS_PATH = "/api/artifacts/documents"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A lineage record is only trusted with the fields the conflict UI reads. */
function versionRecord(value: unknown): DocumentVersionRecord | null {
  if (!isRecord(value) || typeof value.versionID !== "string") return null
  if (typeof value.documentID !== "string" || typeof value.version !== "number") return null
  if (typeof value.kind !== "string" || typeof value.createdAt !== "string") return null
  return value as unknown as DocumentVersionRecord
}

function versionResponse(value: unknown): DocumentVersionResponse | null {
  const record = versionRecord(value)
  if (!record || !isRecord(value)) return null
  if (typeof value.url !== "string" || typeof value.expiresAt !== "string") return null
  return value as unknown as DocumentVersionResponse
}

/** The 409 body is the whole point of the local read; anything else is a failure. */
function conflictResponse(value: unknown): DocumentConflictResponse | null {
  if (!isRecord(value) || !isRecord(value.error)) return null
  if (value.error.code !== "artifact_conflict") return null
  return {
    error: {
      code: "artifact_conflict",
      message: typeof value.error.message === "string" ? value.error.message : "",
    },
    current: versionRecord(value.current),
    parent: versionRecord(value.parent),
    parentVersionID: typeof value.parentVersionID === "string" ? value.parentVersionID : null,
  }
}

async function readList(
  fetchImpl: typeof fetch,
  path: string,
): Promise<DocumentVersionResponse[]> {
  try {
    const response = await fetchImpl(path, {
      credentials: "same-origin",
      headers: { accept: "application/json" },
    })
    if (!response.ok) return []
    const body: unknown = await response.json()
    return Array.isArray(body) ? (body as DocumentVersionResponse[]) : []
  } catch {
    return []
  }
}

export function documentEndpoints(fetchImpl: typeof fetch = globalThis.fetch): DocumentEndpoints {
  return {
    listVersions(sessionID: string): Promise<DocumentVersionResponse[]> {
      const query = new URLSearchParams({ sessionID })
      return readList(fetchImpl, `${DOCUMENTS_PATH}?${query.toString()}`)
    },

    listDocumentVersions(documentID: string): Promise<DocumentVersionResponse[]> {
      return readList(fetchImpl, `${DOCUMENTS_PATH}/${encodeURIComponent(documentID)}/versions`)
    },

    async saveVersion(draft: DocumentSaveRequest): Promise<DocumentSaveResult> {
      let response: Response
      try {
        response = await fetchImpl(DOCUMENTS_PATH, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(draft),
        })
      } catch {
        return { ok: false, reason: "failed" }
      }
      if (response.status === 409) {
        const conflict = conflictResponse(await response.json().catch(() => null))
        return conflict
          ? { ok: false, reason: "conflict", conflict }
          : { ok: false, reason: "failed" }
      }
      if (response.status === 400) return { ok: false, reason: "invalid" }
      if (response.status !== 201) return { ok: false, reason: "failed" }
      const version = versionResponse(await response.json().catch(() => null))
      return version ? { ok: true, version } : { ok: false, reason: "failed" }
    },
  }
}

export const documents = documentEndpoints()
