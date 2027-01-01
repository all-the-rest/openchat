import type {
  ArtifactDocumentSummary,
  ArtifactPart,
  ErrorPart,
  Part,
  ToolPart,
  ToolStatus,
} from "@openchat/contracts"
import { generatedOutputSchema, isDocumentKind } from "@openchat/contracts"

/**
 * Readers for untrusted event/snapshot payloads. Kept out of `fold.ts` so the
 * reducer stays about message transitions and both the snapshot path and the
 * live artifact event path use the same validation.
 */

export function readString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === "string" ? value : undefined
}

export function readNumber(data: Record<string, unknown>, key: string): number | undefined {
  const value = data[key]
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

export function readBoolean(data: Record<string, unknown>, key: string): boolean | undefined {
  const value = data[key]
  return typeof value === "boolean" ? value : undefined
}

/** Reads the model id out of a `ModelRef`-shaped value without assuming its type. */
export function readModelID(value: unknown): string {
  if (value === null || typeof value !== "object") return ""
  const modelID = (value as Record<string, unknown>).modelID
  return typeof modelID === "string" ? modelID : ""
}

const TOOL_STATUSES: readonly ToolStatus[] = ["queued", "running", "success", "error"]

export function readToolPart(value: unknown): ToolPart | null {
  if (value === null || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  if (raw.type !== "tool") return null
  const id = typeof raw.id === "string" ? raw.id : undefined
  const name = typeof raw.name === "string" ? raw.name : undefined
  const status =
    typeof raw.status === "string" && TOOL_STATUSES.includes(raw.status as ToolStatus)
      ? (raw.status as ToolStatus)
      : undefined
  if (!id || !name || !status) return null

  const part: ToolPart = {
    type: "tool",
    id,
    callID: typeof raw.callID === "string" ? raw.callID : id,
    name,
    status,
  }
  if (typeof raw.input === "string") part.input = raw.input
  if (typeof raw.output === "string") part.output = raw.output
  if (typeof raw.error === "string") part.error = raw.error
  if (typeof raw.startedAt === "number") part.startedAt = raw.startedAt
  if (typeof raw.endedAt === "number") part.endedAt = raw.endedAt
  if (status === "success" && (name === "code" || name === "document")) {
    const ref = generatedOutputSchema.safeParse(raw.generatedOutput)
    if (ref.success) {
      part.generatedOutput = ref.data
      if (typeof raw.generatedOutputBefore === "string" && /^[1-9][0-9]{0,18}$/.test(raw.generatedOutputBefore)) {
        part.generatedOutputBefore = raw.generatedOutputBefore
      }
    }
  }
  return part
}

/** Additive lineage summary; a wrong kind or version makes the part unusable. */
export function readDocumentSummary(value: unknown): ArtifactDocumentSummary | null {
  if (value === null || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  const documentID = typeof raw.documentID === "string" ? raw.documentID : ""
  const versionID = typeof raw.versionID === "string" ? raw.versionID : ""
  const version = typeof raw.version === "number" && Number.isSafeInteger(raw.version) && raw.version > 0
    ? raw.version
    : 0
  if (!documentID || !versionID || version === 0 || !isDocumentKind(raw.kind)) return null
  return { documentID, versionID, version, kind: raw.kind }
}

export function readArtifactPart(value: unknown): ArtifactPart | null {
  if (value === null || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  if (typeof raw.id !== "string" || raw.id.length === 0) return null
  if (typeof raw.artifactID !== "string" || typeof raw.title !== "string") return null
  const part: ArtifactPart = {
    type: "artifact",
    id: raw.id,
    artifactID: raw.artifactID,
    title: raw.title,
  }
  if (typeof raw.mime === "string") part.mime = raw.mime
  const document = readDocumentSummary(raw.document)
  if (document) part.document = document
  return part
}

export function readSnapshotPart(value: unknown): Part | null {
  if (value === null || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  if (typeof raw.id !== "string" || raw.id.length === 0) return null
  const text = typeof raw.text === "string" ? raw.text : ""

  if (raw.type === "text") return { type: "text", id: raw.id, text }
  if (raw.type === "reasoning") return { type: "reasoning", id: raw.id, text }
  if (raw.type === "tool") return readToolPart(raw)
  if (raw.type === "artifact") return readArtifactPart(raw)
  if (raw.type === "error") {
    const part: ErrorPart = {
      type: "error",
      id: raw.id,
      message: typeof raw.message === "string" ? raw.message : "",
    }
    if (typeof raw.code === "string") part.code = raw.code
    if (typeof raw.retryable === "boolean") part.retryable = raw.retryable
    return part
  }
  return null
}

/**
 * Merges an authoritative message snapshot into the transcript: parts are
 * matched by id, existing ones are replaced and new ones appended. Parts that
 * the snapshot does not mention survive, so a partial snapshot never truncates
 * the transcript (spec 10 M).
 */
export function mergeSnapshotParts(current: Part[], snapshot: Part[]): Part[] {
  if (snapshot.length === 0) return current
  const merged = [...current]
  for (const part of snapshot) {
    const index = merged.findIndex((entry) => entry.id === part.id)
    if (index === -1) merged.push(part)
    else merged[index] = part
  }
  return merged
}
