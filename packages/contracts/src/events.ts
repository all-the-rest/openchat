import { z } from "zod"
import { createCapabilitiesSchema } from "./capabilities"

import type { ArtifactDocumentSummary } from "./artifacts/document"
import type { ToolPart } from "./transcript"
import type { FallbackReason, ModelRef } from "./turn-policy"

/**
 * Contract event names. Fake/live normalize the core set; the
 * updated/deleted/subagent and automation extensions are Hans-emitted.
 */
export const EVENT = {
  sessionCreated: "session.created",
  sessionUpdated: "session.updated",
  capabilityRegistryChanged: "capability.registry.changed",
  sessionDeleted: "session.deleted",
  sessionSubagent: "session.subagent",
  automationDelivered: "automation.delivered",
  automationRunFinished: "automation.run.finished",
  executionStarted: "session.execution.started",
  executionSucceeded: "session.execution.succeeded",
  executionFailed: "session.execution.failed",
  textDelta: "session.text.delta",
  reasoningDelta: "session.reasoning.delta",
  toolUpdated: "session.tool.updated",
  messageCompleted: "session.message.completed",
  sessionAttentionChanged: "session.attention.changed",
  inboxEnqueued: "session.inbox.enqueued",
  inboxDelivered: "session.inbox.delivered",
  inboxCancelled: "session.inbox.cancelled",
  inboxDeliveryChanged: "session.inbox.delivery.changed",
  interrupted: "session.interrupted",
  usageUpdated: "session.usage.updated",
  usageRecorded: "session.usage.recorded",
  retryScheduled: "session.retry.scheduled",
  compactionStarted: "session.compaction.started",
  compactionDelta: "session.compaction.delta",
  compactionEnded: "session.compaction.ended",
  compactionFailed: "session.compaction.failed",
  permissionAsked: "permission.asked",
  permissionReplied: "permission.replied",
  formCreated: "form.created",
  formReplied: "form.replied",
  formCancelled: "form.cancelled",
  error: "session.error",
  fallbackNotice: "chat.fallback.notice",
  turnOutcome: "turn.outcome",
  /** A document artifact version written by the agent; carries no signed URL. */
  artifact: "session.artifact",
} as const

export type EventType = (typeof EVENT)[keyof typeof EVENT]

export interface DurableRef {
  aggregateID: string
  seq: number
  version: number
}

export interface EventEnvelope {
  id: string
  created: number
  type: string
  data: Record<string, unknown>
  durable?: DurableRef
}

export interface TextDeltaData {
  sessionID: string
  messageID: string
  partID: string
  delta: string
}

export interface ReasoningDeltaData extends TextDeltaData {}

export interface ToolUpdatedData {
  sessionID: string
  messageID: string
  part: ToolPart
}

export interface ExecutionData {
  sessionID: string
  messageID: string
}

export interface SessionErrorData {
  sessionID: string
  messageID?: string
  message: string
  code?: string
  retryable?: boolean
}

export interface FallbackNoticeData {
  sessionID: string
  messageID?: string
  from: ModelRef
  to: ModelRef
  reason?: FallbackReason
  attempts: number
}

export interface TurnOutcomeData {
  sessionID: string
  requested: ModelRef
  answered?: ModelRef
  fellBack: boolean
  reason?: FallbackReason
  attempts: number
  costMicros?: number
}

/**
 * One live artifact receipt. `partID` is the opaque version id, so a replayed
 * event cannot add a second part. The renderer re-reads the metadata; only the
 * content-addressed id and the additive lineage summary travel on the wire.
 */
export interface ArtifactEventData {
  sessionID: string
  messageID: string
  partID: string
  artifactID: string
  title: string
  mime?: string
  document?: ArtifactDocumentSummary
}

/** Scripted fake scenarios; `rich` exercises the M2 renderers. */
export type FakeScenario =
  | "default"
  | "rich"
  | "static-gfm"
  | "reasoning"
  | "tools"
  | "error"
  | "abort"
  | "slow"
  /** Retryable failures before and after a streamed delta. */
  | "fallback" | "fallback-text"

export const promptRequestSchema = z.object({
  text: z.string().min(1).max(32_000),
  /** `queue` accepts a prompt while a run is active instead of rejecting it. */
  delivery: z.literal("queue").optional(),
  model: z.string().min(1).max(200).optional(),
  variant: z.string().min(1).max(200).optional(),
  agent: z.string().min(1).max(200).optional(),
})

export const createSessionRequestSchema = z.object({
  capabilities: createCapabilitiesSchema.optional(),
  title: z.string().min(1).max(120).optional(),
  model: z.string().min(1).max(200).optional(),
  agent: z.string().min(1).max(200).optional(),
})

/** bcrypt only reads the first 72 bytes; a longer password would silently
 * lose its tail, so length is measured in UTF-8 bytes, not code units. */
export const BCRYPT_PASSWORD_MAX_BYTES = 72

export const passwordSchema = z
  .string()
  .min(1)
  .max(256)
  .refine(
    (value) => new TextEncoder().encode(value).length <= BCRYPT_PASSWORD_MAX_BYTES,
    `password must be at most ${BCRYPT_PASSWORD_MAX_BYTES} bytes`,
  )

export const loginRequestSchema = z.object({
  // The login identifier is the account email; the field name stays `user` for
  // API compatibility (owner decision in #94). 254 is the maximum address length.
  user: z.string().min(1).max(254),
  password: z.string().min(1).max(256),
})

/** Admin invite creation; the BFF mints the token and owns the lifetime. */
export const inviteCreateRequestSchema = z.object({}).strict()

/** Body of the public, one-time invite acceptance route (session mode). */
export const inviteAcceptRequestSchema = z.object({
  token: z.string().min(20).max(128),
  email: z.string().min(1).max(254),
  password: passwordSchema.min(8),
})

/**
 * Header-mode acceptance has no password: the account is bound to the trusted
 * identity the gate already authenticated. The token still gates onboarding —
 * no identity without a valid invite is ever auto-created.
 */
export const inviteAcceptHeaderRequestSchema = z.object({
  token: z.string().min(20).max(128),
  email: z.string().min(1).max(254),
})

export type InviteAcceptHeaderRequest = z.infer<typeof inviteAcceptHeaderRequestSchema>

/**
 * Self-service password change (#94). Proves the current credential first so
 * a stolen cookie alone cannot lock the owner out; the BFF bumps the session
 * epoch on success, revoking every other cookie of that account.
 */
export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: passwordSchema.min(8),
})

export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>

export const eventEnvelopeSchema = z.object({
  id: z.string(),
  created: z.number(),
  type: z.string(),
  data: z.record(z.string(), z.unknown()),
  durable: z
    .object({ aggregateID: z.string(), seq: z.number(), version: z.number() })
    .optional(),
})
