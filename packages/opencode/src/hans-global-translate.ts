import { EVENT } from "@openchat/contracts"
import { asRecord, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"
import type { HansFrame } from "./hans-sse"

const MAX_ID = 200 // contract ids stay bounded; malformed overlong ids fail closed
const MAX_TEXT = 200 // bounded passthrough metadata (outcomes, field names, labels)

export interface HansGlobalEvent {
  type: string
  data: Record<string, unknown>
}

function boundedId(value: unknown, sanitize: Sanitize): string | undefined {
  const raw = idText(value)
  if (!raw) return undefined
  const clean = sanitize(raw)
  return clean.length > 0 && clean.length <= MAX_ID ? clean : undefined
}

function boundedText(value: unknown, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value)
  if (clean.length === 0) return undefined
  return clean.length <= MAX_TEXT ? clean : clean.slice(0, MAX_TEXT)
}

function finiteCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : undefined
}

function sessionIDOf(data: Record<string, unknown>, sanitize: Sanitize) {
  return boundedId(data.sessionId ?? data.sessionID, sanitize)
}

/** `session.updated` fields the adapter cannot synthesize: title-only updates
 * drop, the others forward their names and (since hans#73) bounded values. */
const UNSYNTHESIZABLE_SESSION_FIELDS = new Set([
  "model",
  "pinned",
  "archived",
  "paused",
  "capabilities",
])

/** Maps one envelope onto a contract event or `undefined` to drop: locally
 * synthesized types drop; `queue.*` maps to inbox (ids only); resync is
 * loop-handled, never emitted. */
export function translateHansGlobalEvent(
  frame: HansFrame,
  sanitize: Sanitize,
): HansGlobalEvent | undefined {
  const type = typeof frame.type === "string" ? frame.type : ""
  const data = asRecord(frame.data) ?? {}

  switch (type) {
    case "session.created": {
      // No local emitter, so forwarding cannot duplicate an adapter event.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      const out: Record<string, unknown> = { sessionID }
      const agent = boundedText(data.agent, sanitize)
      if (agent) out.agent = agent
      return { type: EVENT.sessionCreated, data: out }
    }
    case "session.deleted": {
      // The adapter deletes without emitting, so this is the only push signal.
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID) return undefined
      return { type: EVENT.sessionDeleted, data: { sessionID } }
    }
    case "session.updated": {
      const sessionID = sessionIDOf(data, sanitize)
      if (!sessionID || !Array.isArray(data.fields)) return undefined
      // Dedup (first-seen) and cap: the payload array is untrusted.
      const fields = [
        ...new Set(
          data.fields
            .map((field) => (typeof field === "string" ? sanitize(field) : ""))
            .filter((field) => UNSYNTHESIZABLE_SESSION_FIELDS.has(field)),
        ),
      ].slice(0, UNSYNTHESIZABLE_SESSION_FIELDS.size)
      if (fields.length === 0) return undefined
      // Since Hans v0.9.2 the broadcast carries the changed values next to
      // the names (hans#73); forward only the bounded values of forwarded
      // fields so clients can apply them instead of re-reading the list.
      const out: Record<string, unknown> = { sessionID, fields }
      if (fields.includes("paused") && typeof data.paused === "boolean") {
        out.paused = data.paused
      }
      if (fields.includes("pinned") && typeof data.pinned === "boolean") {
        out.pinned = data.pinned
      }
      if (fields.includes("archived") && typeof data.archived === "boolean") {
        out.archived = data.archived
      }
      if (fields.includes("model")) {
        const model = boundedText(data.model, sanitize)
        if (model) out.model = model
      }
      if (fields.includes("capabilities") && typeof data.capabilityRevision === "number" &&
          Number.isSafeInteger(data.capabilityRevision) && data.capabilityRevision > 0) {
        out.capabilityRevision = data.capabilityRevision
      }
      return { type: EVENT.sessionUpdated, data: out }
    }
    case "capability.registry.changed": {
      if (data.kind !== "skill" && data.kind !== "mcp") return undefined
      return { type: EVENT.capabilityRegistryChanged, data: { kind: data.kind } }
    }
    case "session.compacted": {
      // `compact()` emits nothing; no summary/reason rides the payload.
      const sessionID = sessionIDOf(data, sanitize)
      const compactionId = boundedId(data.compactionId, sanitize)
      if (!sessionID || !compactionId) return undefined
      return {
        type: EVENT.compactionEnded,
        data: { sessionID, compactionId },
      }
    }
    case "queue.enqueued": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      const out: Record<string, unknown> = {
        sessionID,
        messageID,
        kind: "user",
        delivery: "queue",
      }
      const created = finiteCount(frame.created)
      if (created !== undefined) out.created = created
      return { type: EVENT.inboxEnqueued, data: out }
    }
    case "queue.delivered": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      return { type: EVENT.inboxDelivered, data: { sessionID, messageID } }
    }
    case "queue.cancelled": {
      const sessionID = sessionIDOf(data, sanitize)
      const messageID = boundedId(data.entryId, sanitize)
      if (!sessionID || !messageID) return undefined
      return { type: EVENT.inboxCancelled, data: { sessionID, messageID } }
    }
    case "automation.delivered": {
      const sessionID = sessionIDOf(data, sanitize)
      const automationId = boundedId(data.automationId, sanitize)
      if (!sessionID || !automationId) return undefined
      return {
        type: EVENT.automationDelivered,
        data: { sessionID, automationId },
      }
    }
    case "automation.run.finished": {
      // Ids/metadata only; detail lives in the run-history API, never here.
      const automationId = boundedId(data.automationId, sanitize)
      if (!automationId) return undefined
      const out: Record<string, unknown> = { automationId }
      const run = finiteCount(data.run)
      if (run !== undefined) out.run = run
      for (const key of ["outcome", "trigger", "action"] as const) {
        const value = boundedText(data[key], sanitize)
        if (value) out[key] = value
      }
      const durationMs = finiteCount(data.durationMs)
      if (durationMs !== undefined) out.durationMs = durationMs
      return { type: EVENT.automationRunFinished, data: out }
    }
    // Owner browser surface (#221): the pane renders frames and follows the
    // control lease from these ids/metadata. Bytes, page content, form values,
    // URLs and credentials are never part of the forwarded shape.
    case "browser.frame": {
      const sessionID = sessionIDOf(data, sanitize)
      const frameID = boundedId(data.frameID, sanitize)
      const tabID = boundedId(data.tabID, sanitize)
      if (!sessionID || !frameID || !tabID) return undefined
      const out: Record<string, unknown> = { sessionID, frameID, tabID }
      const attachmentID = boundedId(data.attachmentID, sanitize)
      if (attachmentID) out.attachmentID = attachmentID
      const width = finiteCount(data.width)
      const height = finiteCount(data.height)
      if (width !== undefined && width > 0) out.width = width
      if (height !== undefined && height > 0) out.height = height
      const seq = finiteCount(data.seq)
      if (seq !== undefined) out.seq = seq
      return { type: "browser.frame", data: out }
    }
    case "browser.control": {
      const sessionID = sessionIDOf(data, sanitize)
      const control =
        data.control === "owner" ? "owner" : data.control === "agent" ? "agent" : undefined
      if (!sessionID || !control) return undefined
      const out: Record<string, unknown> = { sessionID, control }
      const attachmentID = boundedId(data.attachmentId ?? data.attachmentID, sanitize)
      if (attachmentID) out.attachmentID = attachmentID
      const status = boundedText(data.status, sanitize)
      if (status) out.status = status
      const lease = finiteCount(data.leaseExpiresAt)
      if (lease !== undefined) out.leaseExpiresAt = lease
      return { type: "browser.control", data: out }
    }
    case "attachment.attached": {
      const sessionID = sessionIDOf(data, sanitize)
      const attachmentID = boundedId(data.attachmentId ?? data.attachmentID, sanitize)
      if (!sessionID || !attachmentID) return undefined
      const out: Record<string, unknown> = { sessionID, attachmentID }
      const surface = boundedText(data.surface, sanitize)
      if (surface) out.surface = surface
      if (data.role === "viewer" || data.role === "controller") out.role = data.role
      const seq = finiteCount(data.seq)
      if (seq !== undefined) out.seq = seq
      return { type: "attachment.attached", data: out }
    }
    case "attachment.replaced": {
      const sessionID = sessionIDOf(data, sanitize)
      const attachmentID = boundedId(data.attachmentId ?? data.attachmentID, sanitize)
      const replaced = boundedId(data.replacedAttachmentId, sanitize)
      if (!sessionID || !attachmentID || !replaced) return undefined
      const out: Record<string, unknown> = { sessionID, attachmentID, replacedAttachmentID: replaced }
      const surface = boundedText(data.surface, sanitize)
      if (surface) out.surface = surface
      if (data.role === "viewer" || data.role === "controller") out.role = data.role
      return { type: "attachment.replaced", data: out }
    }
    case "attachment.detached": {
      const sessionID = sessionIDOf(data, sanitize)
      const attachmentID = boundedId(data.attachmentId ?? data.attachmentID, sanitize)
      if (!sessionID || !attachmentID) return undefined
      const out: Record<string, unknown> = { sessionID, attachmentID }
      const surface = boundedText(data.surface, sanitize)
      if (surface) out.surface = surface
      const reason = boundedText(data.reason, sanitize)
      if (reason) out.reason = reason
      return { type: "attachment.detached", data: out }
    }
    default:
      // message.added / run.* / permission.* / form.* / handoff.requested /
      // resync_required: covered by local synthesis (see the table above) or
      // handled by the consumer loop; drop without emitting.
      return undefined
  }
}
