/**
 * Immutable document versions over the content-addressed artifact store.
 *
 * The BFF is the only writer. Each accepted save appends one record to the
 * `document.json` of its content directory; the bytes themselves are written
 * once by `ArtifactStore.storeBytes`. Conflict detection is a pure head check:
 * this class never overwrites a record or mutates an existing version.
 */

import { randomUUID } from "node:crypto"
import type {
  DocumentKind,
  DocumentVersionRecord,
} from "@openchat/contracts/artifacts/document"
import {
  DOCUMENT_REASONS,
  isDocumentID,
  isVersionID,
  validateDocumentContent,
} from "@openchat/contracts/artifacts/document"
import { ARTIFACT_DOCUMENT_FILE, ARTIFACT_MEDIA_FILE } from "@openchat/contracts/artifacts/id"
import { ARTIFACT_HTML_MIME } from "@openchat/contracts/artifacts/mime"
import type { ArtifactMeta } from "@openchat/contracts"
import {
  headVersion,
  readVersionRecords,
  sortVersions,
  writeVersionRecords,
} from "./artifacts-documents-records"
import { ARTIFACT_LIST_LIMIT, ArtifactStore, cleanTitle } from "./artifacts-store"

const MARKDOWN_MIME = "text/markdown; charset=utf-8"
const TEXT_MIME = "text/plain; charset=utf-8"

export interface ArtifactDocumentStoreOptions {
  dir: string
  /** Injected clock for `createdAt`; tests advance it. */
  now?: () => number
  /** Shared content-addressed store; supplied by the route when one exists. */
  artifacts?: ArtifactStore
}

/** Untrusted input: the store validates every field before any file is built. */
export interface DocumentVersionDraft {
  title: unknown
  kind: unknown
  content: unknown
  documentID?: unknown
  parentVersionID?: unknown
  sessionID?: unknown
  messageID?: unknown
}

export type DocumentCreateResult =
  | { ok: true; version: DocumentVersionRecord; artifact: ArtifactMeta }
  | { ok: false; code: "artifacts_invalid"; reason: string }
  | {
      ok: false
      code: "artifact_conflict"
      reason: string
      current: DocumentVersionRecord | null
      parent: DocumentVersionRecord | null
    }

function invalid(reason: string): DocumentCreateResult {
  return { ok: false, code: "artifacts_invalid", reason }
}

/** The stored/read MIME of one kind; shared with the event producer. */
export function documentMime(kind: DocumentKind): string {
  if (kind === "html-email") return ARTIFACT_HTML_MIME
  return kind === "markdown" ? MARKDOWN_MIME : TEXT_MIME
}

function blobLayout(kind: DocumentKind): { mime: string; file: string } {
  if (kind === "html-email") return { mime: documentMime(kind), file: ARTIFACT_DOCUMENT_FILE }
  // Markdown and text stay source-only: their bytes are served as text, never
  // compiled into HTML by this slice.
  return { mime: documentMime(kind), file: ARTIFACT_MEDIA_FILE }
}

export class ArtifactDocumentStore {
  private readonly dir: string
  private readonly now: () => number
  private readonly artifacts: ArtifactStore

  constructor(options: ArtifactDocumentStoreOptions) {
    this.dir = options.dir
    this.now = options.now ?? (() => Date.now())
    this.artifacts = options.artifacts ?? new ArtifactStore({ dir: options.dir, now: this.now })
  }

  /** One lineage, newest first. Unknown, malformed and absent id => `[]`. */
  async readDocumentVersions(documentID: unknown): Promise<DocumentVersionRecord[]> {
    if (!isDocumentID(documentID)) return []
    const metas = await this.artifacts.listAll()
    const grouped = await Promise.all(
      metas.map((meta) => readVersionRecords(this.dir, meta.id)),
    )
    const seen = new Set<string>()
    return sortVersions(grouped.flat().filter((record) => {
      if (record.documentID !== documentID || seen.has(record.versionID)) return false
      seen.add(record.versionID)
      return true
    }))
  }

  /** Current head of one lineage, or `null` for a new/unknown document. */
  async readDocumentHead(documentID: unknown): Promise<DocumentVersionRecord | null> {
    if (!isDocumentID(documentID)) return null
    return headVersion(await this.readDocumentVersions(documentID), documentID)
  }

  /** All lineages, newest first; used by the dedicated read route. */
  async listDocumentVersions(limit = ARTIFACT_LIST_LIMIT): Promise<DocumentVersionRecord[]> {
    const metas = await this.artifacts.listAll()
    const grouped = await Promise.all(
      metas.map((meta) => readVersionRecords(this.dir, meta.id)),
    )
    const seen = new Set<string>()
    const found = grouped.flat().filter((record) => {
      if (seen.has(record.versionID)) return false
      seen.add(record.versionID)
      return true
    })
    return sortVersions(found).slice(0, Math.max(1, Math.min(limit, ARTIFACT_LIST_LIMIT)))
  }

  /**
   * Accepts a first version with no `documentID` and every later version whose
   * `parentVersionID` is the current head. A stale parent returns a conflict
   * result before any file is written; the route turns it into a 409.
   */
  async createDocumentVersion(draft: DocumentVersionDraft): Promise<DocumentCreateResult> {
    if (typeof draft.title !== "string") return invalid(DOCUMENT_REASONS.title)
    const content = validateDocumentContent(draft.kind, draft.content)
    if (!content.ok) return invalid(content.reason)
    if (draft.documentID !== undefined && !isDocumentID(draft.documentID)) {
      return invalid(DOCUMENT_REASONS.document)
    }
    if (draft.parentVersionID !== undefined && !isVersionID(draft.parentVersionID)) {
      return invalid(DOCUMENT_REASONS.parent)
    }
    if (draft.sessionID !== undefined && typeof draft.sessionID !== "string") {
      return invalid(DOCUMENT_REASONS.session)
    }
    if (draft.messageID !== undefined && typeof draft.messageID !== "string") {
      return invalid(DOCUMENT_REASONS.message)
    }

    const newLineage = draft.documentID === undefined
    const documentID = newLineage ? randomUUID() : (draft.documentID as string)
    // Single-writer assumption: OpenChat is a single-user deployment, so the
    // head check below and the append that follows are not serialized against
    // each other. A second concurrent save with the same parent would get the
    // same head answer and could append a second `version: 2` record; it never
    // overwrites content (bytes are content-addressed), so the no-silent-
    // overwrite guarantee holds. Revisit with per-user ownership (#94).
    const records = newLineage ? [] : await this.readDocumentVersions(documentID)
    const head = headVersion(records, documentID)
    if (!newLineage && (head === null || draft.parentVersionID !== head.versionID)) {
      const parentVersionID = typeof draft.parentVersionID === "string" ? draft.parentVersionID : null
      const parent = records.find((record) => record.versionID === parentVersionID) ?? null
      return {
        ok: false,
        code: "artifact_conflict",
        reason: DOCUMENT_REASONS.conflict,
        current: head,
        parent,
      }
    }

    const kind = draft.kind as DocumentKind
    const layout = blobLayout(kind)
    const stored = await this.artifacts.storeBytes(
      Buffer.from(draft.content as string, "utf8"),
      cleanTitle(draft.title),
      layout.mime,
      layout.file,
    )
    if (!stored.ok) return invalid(stored.reason)

    const version: DocumentVersionRecord = {
      versionID: randomUUID(),
      documentID,
      contentID: stored.artifact.id,
      version: head ? head.version + 1 : 1,
      kind,
      createdAt: new Date(this.now()).toISOString(),
    }
    if (head) version.parentVersionID = head.versionID
    if (typeof draft.sessionID === "string") version.sessionID = draft.sessionID
    if (typeof draft.messageID === "string") version.messageID = draft.messageID
    // `createdBy` is deliberately never copied from the request (#94).

    const own = await readVersionRecords(this.dir, stored.artifact.id)
    if (!own.some((record) => record.versionID === version.versionID)) {
      await writeVersionRecords(this.dir, stored.artifact.id, [...own, version])
    }
    return { ok: true, version, artifact: stored.artifact }
  }
}
