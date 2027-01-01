import { z } from "zod"

import { DOCUMENT_KINDS, type ArtifactDocumentSummary } from "./artifacts/document"
import type { TokenUsage } from "./compaction"

/** Roles that can appear in a transcript. */
export type Role = "user" | "assistant" | "system"

export type ToolStatus = "queued" | "running" | "success" | "error"

export interface TextPart {
  type: "text"
  id: string
  text: string
}

export interface ReasoningPart {
  type: "reasoning"
  id: string
  text: string
}

/** Immutable metadata emitted only by a successful host publication. */
export const generatedOutputSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  displayName: z.string().min(1).max(200).refine((name) =>
    new TextEncoder().encode(name).length <= 200 &&
    name !== "." && name !== ".." && !/[\\/\u0000-\u001f\u007f]/.test(name),
  ),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  mime: z.enum(["text/plain", "application/pdf", "application/octet-stream", "image/png", "image/jpeg"]),
  byteLength: z.number().int().min(0).max(16 * 1024 * 1024),
}).strict()
export type GeneratedOutput = z.infer<typeof generatedOutputSchema>

export interface ToolPart {
  type: "tool"
  id: string
  callID: string
  name: string
  status: ToolStatus
  input?: string
  output?: string
  error?: string
  startedAt?: number
  endedAt?: number
  generatedOutput?: GeneratedOutput
  /** Optional transcript page locator; never an authorization proof. */
  generatedOutputBefore?: string
}

export interface ErrorPart {
  type: "error"
  id: string
  message: string
  code?: string
  retryable?: boolean
}

/**
 * A produced artifact. No signed URL is persisted: the renderer re-reads it.
 * A document artifact adds an immutable lineage summary; the renderer uses it
 * to pick the read-only presentation without duplicating flat version fields.
 */
export interface ArtifactPart {
  type: "artifact"
  id: string
  artifactID: string
  title: string
  /** MIME sniffed at write time; absent on legacy HTML documents. */
  mime?: string
  document?: ArtifactDocumentSummary
}

export type Part = TextPart | ReasoningPart | ToolPart | ErrorPart | ArtifactPart

export type MessageStatus = "streaming" | "complete" | "stopped" | "error"

export interface Message {
  id: string
  sessionID: string
  role: Role
  parts: Part[]
  created: number
  status: MessageStatus
  /** Token usage the host reported for this message, when it reported any. */
  usage?: TokenUsage
}

/** Opt-in transcript page for a newest-to-oldest history walk. Messages
 * inside each page retain their chronological (oldest-first) order.
 * The opaque cursor is exclusive and is not a message offset. */
export interface TranscriptPageRequest {
  limit: number
  before?: string
}

export interface TranscriptPage {
  messages: Message[]
  nextBefore: string | null
}

export const TRANSCRIPT_PAGE_DEFAULT = 50
export const TRANSCRIPT_PAGE_MAX = 100
// Leave a full MiB of headroom under the Rune bridge's 4 MiB JSON cap.
export const TRANSCRIPT_PAGE_MAX_BYTES = 3 * 1024 * 1024

export const toolPartSchema = z.object({
  type: z.literal("tool"),
  id: z.string(),
  callID: z.string(),
  name: z.string(),
  status: z.enum(["queued", "running", "success", "error"]),
  input: z.string().optional(),
  output: z.string().optional(),
  error: z.string().optional(),
  startedAt: z.number().optional(),
  endedAt: z.number().optional(),
  generatedOutput: generatedOutputSchema.optional(),
  generatedOutputBefore: z.string().regex(/^[1-9][0-9]{0,18}$/).optional(),
})

export const artifactDocumentSummarySchema = z.object({
  documentID: z.string(),
  versionID: z.string(),
  version: z.number().int().positive(),
  kind: z.enum(DOCUMENT_KINDS),
})

export const artifactPartSchema = z.object({
  type: z.literal("artifact"),
  id: z.string(),
  artifactID: z.string(),
  title: z.string(),
  mime: z.string().optional(),
  document: artifactDocumentSummarySchema.optional(),
})

export const partSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), id: z.string(), text: z.string() }),
  z.object({ type: z.literal("reasoning"), id: z.string(), text: z.string() }),
  toolPartSchema,
  z.object({
    type: z.literal("error"),
    id: z.string(),
    message: z.string(),
    code: z.string().optional(),
    retryable: z.boolean().optional(),
  }),
  artifactPartSchema,
])

export const tokenUsageSchema = z.object({
  input: z.number(),
  output: z.number(),
  reasoning: z.number(),
  cache: z.object({ read: z.number(), write: z.number() }),
})

export const messageSchema = z.object({
  id: z.string(),
  sessionID: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  parts: z.array(partSchema),
  created: z.number(),
  status: z.enum(["streaming", "complete", "stopped", "error"]),
  usage: tokenUsageSchema.optional(),
})

/** Plain text of a message, used for copy and for E2E assertions. */
export function messageText(message: Message): string {
  return message.parts
    .filter((part): part is TextPart => part.type === "text")
    .map((part) => part.text)
    .join("\n\n")
}
