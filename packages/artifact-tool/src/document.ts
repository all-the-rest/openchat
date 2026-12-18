import type { ArtifactDocumentWriteReceipt, DocumentKind } from "@openchat/contracts"
import { ARTIFACT_TITLE_MAX } from "@openchat/contracts"
import {
  DOCUMENT_REASONS,
  isDocumentID,
  isVersionID,
  validateDocumentContent,
} from "@openchat/contracts/artifacts/document"
import { postDocumentVersion } from "./bff"
import type { BffOptions } from "./bff"

/**
 * `openchat_document_write`: validate the source locally, then store one
 * immutable version through the BFF. The validator is the contract's own pure
 * function, so the tool and the browser route cannot disagree about a kind.
 * Every rejection is a fixed phrase: no source fragment or token is echoed.
 */

export interface DocumentSuccess extends ArtifactDocumentWriteReceipt {}

export type DocumentWriteResult = { ok: true; value: DocumentSuccess } | { ok: false; error: string }

export type DocumentToolDeps = BffOptions

export interface DocumentInput {
  title: string
  kind: DocumentKind
  content: string
  documentID?: string
  parentVersionID?: string
  sessionID?: string
  messageID?: string
}

const OPTIONAL_LABELS = {
  sessionID: "session",
  messageID: "message",
  documentID: "document",
  parentVersionID: "parent",
} as const

type OptionalLabel = keyof typeof OPTIONAL_LABELS

function optionalText(value: unknown, label: OptionalLabel): string | undefined | { error: string } {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length === 0) {
    return { error: DOCUMENT_REASONS[OPTIONAL_LABELS[label]] }
  }
  return value
}

function readInput(input: unknown): { ok: true; value: DocumentInput } | { ok: false; error: string } {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "input: expected a JSON object" }
  }
  const raw = input as Record<string, unknown>
  if (typeof raw.title !== "string") return { ok: false, error: DOCUMENT_REASONS.title }
  const title = raw.title.trim()
  if (title.length === 0 || [...title].length > ARTIFACT_TITLE_MAX) {
    return { ok: false, error: DOCUMENT_REASONS.title }
  }
  const validation = validateDocumentContent(raw.kind, raw.content)
  if (!validation.ok) return { ok: false, error: validation.reason }

  const sessionID = optionalText(raw.sessionID, "sessionID")
  const messageID = optionalText(raw.messageID, "messageID")
  const documentID = optionalText(raw.documentID, "documentID")
  const parentVersionID = optionalText(raw.parentVersionID, "parentVersionID")
  for (const [value, label, valid] of [
    [sessionID, "session", undefined],
    [messageID, "message", undefined],
    [documentID, "document", isDocumentID],
    [parentVersionID, "parent", isVersionID],
  ] as const) {
    if (value && typeof value === "object") return { ok: false, error: value.error }
    if (typeof value === "string" && valid && !valid(value)) {
      return { ok: false, error: DOCUMENT_REASONS[label] }
    }
  }
  // A parent without a document would silently fork a new lineage, and a
  // document without a parent would skip the head check. Both are mistakes.
  const hasDocument = typeof documentID === "string"
  const hasParent = typeof parentVersionID === "string"
  if (hasDocument !== hasParent) {
    return { ok: false, error: DOCUMENT_REASONS[hasDocument ? "parent" : "document"] }
  }
  return {
    ok: true,
    value: {
      title,
      kind: raw.kind as DocumentKind,
      content: raw.content as string,
      ...(typeof sessionID === "string" ? { sessionID } : {}),
      ...(typeof messageID === "string" ? { messageID } : {}),
      ...(typeof documentID === "string" ? { documentID } : {}),
      ...(typeof parentVersionID === "string" ? { parentVersionID } : {}),
    },
  }
}

export async function writeDocument(
  input: unknown,
  deps: DocumentToolDeps,
): Promise<DocumentWriteResult> {
  const parsed = readInput(input)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  const posted = await postDocumentVersion(deps, parsed.value)
  if (!posted.ok) return { ok: false, error: posted.error }
  return { ok: true, value: posted.receipt }
}
