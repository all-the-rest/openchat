/**
 * `document.json` file I/O for artifact lineages. Kept separate from both
 * stores so the content-addressed store and the document store read the exact
 * same array and neither module depends on the other's class.
 *
 * A missing, unreadable or malformed file is an empty lineage. Individual bad
 * records are skipped: one corrupt line must not hide every other version.
 */

import { readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type {
  ArtifactDocumentSummary,
  DocumentVersionRecord,
} from "@openchat/contracts/artifacts/document"
import {
  isDocumentID,
  isDocumentKind,
  isVersionID,
} from "@openchat/contracts/artifacts/document"
import {
  ARTIFACT_DOCUMENT_META_FILE,
  isArtifactId,
} from "@openchat/contracts/artifacts/id"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined
}

/** Only a structurally complete record is usable; no field is inferred. */
function validRecord(value: unknown, contentID: string): DocumentVersionRecord | null {
  if (!isRecord(value)) return null
  if (!isVersionID(value.versionID) || !isDocumentID(value.documentID)) return null
  if (typeof value.contentID !== "string" || !isArtifactId(value.contentID)) return null
  if (value.contentID !== contentID) return null
  if (typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version < 1) {
    return null
  }
  if (!isDocumentKind(value.kind) || typeof value.createdAt !== "string") return null
  if (value.parentVersionID !== undefined && !isVersionID(value.parentVersionID)) return null

  const record: DocumentVersionRecord = {
    versionID: value.versionID,
    documentID: value.documentID,
    contentID,
    version: value.version,
    kind: value.kind,
    createdAt: value.createdAt,
  }
  for (const field of ["parentVersionID", "sessionID", "messageID", "createdBy"] as const) {
    const text = optionalString(value[field])
    if (text !== undefined) Object.assign(record, { [field]: text })
  }
  return record
}

/** Newest first: ISO timestamps sort lexicographically; ids break ties. */
export function sortVersions(records: readonly DocumentVersionRecord[]): DocumentVersionRecord[] {
  return [...records].sort((left, right) => {
    if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1
    if (left.version !== right.version) return right.version - left.version
    return left.versionID.localeCompare(right.versionID)
  })
}

/** Missing, malformed or hostile content ids all produce an empty lineage. */
export async function readVersionRecords(
  dir: string,
  contentID: string,
): Promise<DocumentVersionRecord[]> {
  if (!isArtifactId(contentID)) return []
  try {
    const parsed: unknown = JSON.parse(
      await readFile(join(dir, contentID, ARTIFACT_DOCUMENT_META_FILE), "utf8"),
    )
    if (!Array.isArray(parsed)) return []
    const found = parsed
      .map((entry) => validRecord(entry, contentID))
      .filter((entry): entry is DocumentVersionRecord => entry !== null)
    return sortVersions(found)
  } catch {
    return []
  }
}

/** Write through a sibling temporary name, as `meta.json` does. */
export async function writeVersionRecords(
  dir: string,
  contentID: string,
  records: readonly DocumentVersionRecord[],
): Promise<void> {
  if (!isArtifactId(contentID)) return
  const path = join(dir, contentID, ARTIFACT_DOCUMENT_META_FILE)
  const temporary = `${path}.tmp`
  await writeFile(temporary, JSON.stringify(sortVersions(records)), "utf8")
  await rename(temporary, path)
}

export function headVersion(
  records: readonly DocumentVersionRecord[],
  documentID: string,
): DocumentVersionRecord | null {
  return sortVersions(records.filter((record) => record.documentID === documentID))[0] ?? null
}

/** Newest record for a content hash, reduced to the additive `ArtifactMeta` field. */
export function newestSummary(
  records: readonly DocumentVersionRecord[],
): ArtifactDocumentSummary | undefined {
  const newest = sortVersions(records)[0]
  if (!newest) return undefined
  return {
    documentID: newest.documentID,
    versionID: newest.versionID,
    version: newest.version,
    kind: newest.kind,
  }
}
