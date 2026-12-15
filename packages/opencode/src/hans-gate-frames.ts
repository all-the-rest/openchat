import { EVENT } from "@openchat/contracts"
import type { FormField, FormFieldOption, FormRequest } from "@openchat/contracts"
import { serializeArguments } from "./hans-normalize"
import { asRecord, idText } from "./hans-records"
import { sanitizeDeep, type Sanitize } from "./hans-sanitize"
import type { HansFrame } from "./hans-sse"

export interface HansGateEvent {
  type: string
  data: Record<string, unknown>
}

function sessionIDOf(
  frame: HansFrame,
  fallback: string,
  sanitize: Sanitize,
): string {
  const raw = idText(frame.sessionId) ?? fallback
  return sanitize(raw) || sanitize(fallback)
}

function permissionAction(
  frame: HansFrame,
  fallback: string,
  sanitize: Sanitize,
): string {
  const detail = frame.detail ?? frame.action ?? frame.message
  if (typeof detail === "string") {
    const clean = sanitize(detail)
    if (clean.length > 0) return clean
  } else if (detail !== undefined && detail !== null) {
    const clean = sanitize(serializeArguments(sanitizeDeep(detail, sanitize)))
    if (clean.length > 0) return clean
  }
  return fallback
}

function optionOf(raw: unknown, sanitize: Sanitize): FormFieldOption | undefined {
  if (typeof raw === "string") {
    const clean = sanitize(raw)
    return clean.length > 0 ? { value: clean, label: clean } : undefined
  }
  const record = asRecord(raw)
  if (!record) return undefined
  const rawValue =
    typeof record.value === "string"
      ? record.value
      : typeof record.label === "string"
        ? record.label
        : ""
  const rawLabel = typeof record.label === "string" ? record.label : rawValue
  const value = sanitize(rawValue)
  if (!value) return undefined
  const label = sanitize(rawLabel)
  return { value, label: label.length > 0 ? label : value }
}

/**
 * Maps Hans `question` fields `{id,label,type:text|select|multi,options?,required?}`
 * onto the contract field shape. `id` becomes `key`, `label` becomes `title`,
 * `text` becomes `string`, `select` becomes `string` with options, and `multi`
 * becomes `multiselect`. Unknown types and malformed fields are dropped; all
 * labels/keys/options are sanitized.
 */
export function normalizeHansFormFields(
  rawFields: unknown,
  sanitize: Sanitize,
): FormField[] {
  if (!Array.isArray(rawFields)) return []
  const fields: FormField[] = []
  for (const item of rawFields) {
    const record = asRecord(item)
    if (!record) continue
    const rawKey = idText(record.id) ?? idText(record.key)
    if (!rawKey) continue
    const key = sanitize(rawKey)
    if (!key) continue
    const rawLabel =
      typeof record.label === "string"
        ? record.label
        : typeof record.title === "string"
          ? record.title
          : ""
    const title = sanitize(rawLabel)
    const kind = record.type
    if (kind === "text" || kind === "string") {
      const field: FormField = { key, type: "string" }
      if (title.length > 0) field.title = title
      if (record.required === true) field.required = true
      fields.push(field)
      continue
    }
    if (kind !== "select" && kind !== "multi" && kind !== "multiselect") continue
    const options = Array.isArray(record.options)
      ? record.options
          .map((raw) => optionOf(raw, sanitize))
          .filter((option): option is FormFieldOption => option !== undefined)
      : []
    if (kind === "select") {
      const field: FormField = { key, type: "string", options }
      if (title.length > 0) field.title = title
      if (record.required === true) field.required = true
      fields.push(field)
    } else {
      const field: FormField = { key, type: "multiselect", options }
      if (title.length > 0) field.title = title
      if (record.required === true) field.required = true
      fields.push(field)
    }
  }
  return fields
}

/** Maps one Hans `form_asked` frame onto the contract `FormRequest`. */
export function normalizeHansFormRequest(
  frame: HansFrame,
  fallbackSessionID: string,
  sanitize: Sanitize,
): FormRequest | undefined {
  const rawId = idText(frame.formId) ?? idText(frame.form_id) ?? idText(frame.id)
  if (!rawId) return undefined
  const id = sanitize(rawId)
  if (!id) return undefined
  const sessionID = sessionIDOf(frame, fallbackSessionID, sanitize)
  const rawTitle =
    typeof frame.question === "string"
      ? frame.question
      : typeof frame.title === "string"
        ? frame.title
        : ""
  return {
    id,
    sessionID,
    title: sanitize(rawTitle),
    fields: normalizeHansFormFields(frame.fields, sanitize),
  }
}

function permissionReplyOutcome(
  value: unknown,
  sanitize: Sanitize,
): string | undefined {
  if (typeof value !== "string" || value.length === 0) return undefined
  const clean = sanitize(value)
  return clean.length > 0 ? clean : undefined
}

/**
 * Contract `decision` is a user decision (`once`/`always`/`deny`). Hans
 * `expired`/`cancelled` close a gate without a user denial, so they omit
 * `decision` and carry the sanitized Hans `outcome` instead; the web shows its
 * denial notice only for a real `decision: "deny"`.
 */
function contractReplyDecision(outcome: string | undefined): string | undefined {
  if (outcome === "allow") return "once"
  if (outcome === "deny") return "deny"
  return undefined
}

/**
 * Translates Hans gate turn frames into the normalized events the web hooks
 * consume. Fields without a contract slot (permission timestamps, Hans form
 * field ids beyond `key`, form tool-call linkage) are dropped explicitly.
 */
export function translateHansGateFrame(
  frame: HansFrame,
  fallbackSessionID: string,
  sanitize: Sanitize,
): HansGateEvent | undefined {
  const type = typeof frame.type === "string" ? frame.type : ""
  const sessionID = sessionIDOf(frame, fallbackSessionID, sanitize)
  if (type === "permission_asked") {
    const rawId = idText(frame.requestId) ?? idText(frame.request_id)
    if (!rawId) return undefined
    const id = sanitize(rawId)
    if (!id) return undefined
    const rawTool = typeof frame.tool === "string" ? sanitize(frame.tool) : ""
    const tool = rawTool.length > 0 ? rawTool : "tool"
    return {
      type: EVENT.permissionAsked,
      data: {
        sessionID,
        id,
        tool,
        action: permissionAction(frame, tool, sanitize),
        resources: [],
      },
    }
  }
  if (type === "permission_replied") {
    const rawId = idText(frame.requestId) ?? idText(frame.request_id)
    if (!rawId) return undefined
    const requestID = sanitize(rawId)
    if (!requestID) return undefined
    const data: Record<string, unknown> = { sessionID, requestID }
    const outcome = permissionReplyOutcome(frame.decision, sanitize)
    const decision = contractReplyDecision(outcome)
    if (decision !== undefined) data.decision = decision
    else if (outcome !== undefined) data.outcome = outcome
    return { type: EVENT.permissionReplied, data }
  }
  if (type === "form_asked") {
    const form = normalizeHansFormRequest(frame, fallbackSessionID, sanitize)
    if (!form) return undefined
    return {
      type: EVENT.formCreated,
      data: { sessionID: form.sessionID, form },
    }
  }
  if (type === "form_replied") {
    const rawId = idText(frame.formId) ?? idText(frame.form_id)
    if (!rawId) return undefined
    const id = sanitize(rawId)
    if (!id) return undefined
    const data: Record<string, unknown> = { sessionID, id }
    if (typeof frame.decision === "string" && frame.decision.length > 0) {
      data.decision = sanitize(frame.decision)
    }
    return { type: EVENT.formReplied, data }
  }
  return undefined
}

/** Translates one gate frame and emits it through the run callback if usable. */
export function emitHansGateFrame(
  frame: HansFrame,
  fallbackSessionID: string,
  sanitize: Sanitize,
  emit: (type: string, data: Record<string, unknown>) => void,
): void {
  const event = translateHansGateFrame(frame, fallbackSessionID, sanitize)
  if (event) emit(event.type, event.data)
}
