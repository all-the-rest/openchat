import type {
  ErrorPart,
  EventEnvelope,
  Message,
  MessageStatus,
  Part,
  ReasoningPart,
  TextPart,
} from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import { translate, type Locale } from "../i18n"
import {
  readArtifactPart,
  readBoolean,
  readModelID,
  readNumber,
  readSnapshotPart,
  readString,
  readToolPart,
  mergeSnapshotParts,
} from "./parts"

/**
 * Fold one normalized event into the transcript (spec 03).
 *
 * Pure: the input array and its messages are never mutated. Unknown event
 * types return the input reference unchanged so React can skip a render.
 *
 * `locale` defaults to `en`, keeping two-argument callers compiling (the same
 * effect as an overload) while the SSE subscriber passes its active locale.
 */

function replaceMessage(messages: Message[], index: number, message: Message): Message[] {
  return messages.map((current, position) => (position === index ? message : current))
}

function lastStreamingIndex(messages: Message[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.status === "streaming") return index
  }
  return -1
}

function lastAssistantIndex(messages: Message[]): number {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "assistant") return index
  }
  return -1
}

type DeltaType = "text" | "reasoning"

function appendDelta(
  messages: Message[],
  event: EventEnvelope,
  type: DeltaType,
): Message[] {
  const data = event.data
  const messageID = readString(data, "messageID") ?? readString(data, "assistantMessageID")
  const delta = readString(data, "delta") ?? ""
  if (!messageID || delta.length === 0) return messages

  const sessionID = readString(data, "sessionID") ?? ""
  const partID =
    readString(data, "partID") ?? `${type}-${readNumber(data, "ordinal") ?? 0}`

  const index = messages.findIndex((message) => message.id === messageID)
  if (index === -1) {
    const part: TextPart | ReasoningPart = { type, id: partID, text: delta }
    const created: Message = {
      id: messageID,
      sessionID,
      role: "assistant",
      parts: [part],
      created: event.created,
      status: "streaming",
    }
    return [...messages, created]
  }

  const message = messages[index]
  if (!message) return messages

  const partIndex = message.parts.findIndex(
    (part) => part.type === type && part.id === partID,
  )
  const parts: Part[] =
    partIndex === -1
      ? [...message.parts, { type, id: partID, text: delta }]
      : message.parts.map((part, position) => {
          if (position !== partIndex || part.type !== type) return part
          return { ...part, text: part.text + delta }
        })

  return replaceMessage(messages, index, { ...message, parts })
}

function applyToolUpdated(messages: Message[], event: EventEnvelope): Message[] {
  const messageID = readString(event.data, "messageID")
  const part = readToolPart(event.data.part)
  if (!messageID || !part) return messages

  const index = messages.findIndex((message) => message.id === messageID)
  if (index === -1) {
    const created: Message = {
      id: messageID,
      sessionID: readString(event.data, "sessionID") ?? "",
      role: "assistant",
      parts: [part],
      created: event.created,
      status: "streaming",
    }
    return [...messages, created]
  }

  const message = messages[index]
  if (!message) return messages

  const partIndex = message.parts.findIndex((entry) => entry.id === part.id)
  const parts: Part[] =
    partIndex === -1
      ? [...message.parts, part]
      : message.parts.map((entry, position) => (position === partIndex ? part : entry))

  return replaceMessage(messages, index, { ...message, parts })
}

/**
 * A document receipt arrives from the BFF with sessionID and messageID but no
 * model turn. The part id is the version id, so a replay or a durable reload of
 * the same version can never add a second card. A receipt that arrives before
 * its message creates the message shell; `message.completed` fills its text.
 */
function applyArtifactEvent(messages: Message[], event: EventEnvelope): Message[] {
  const messageID = readString(event.data, "messageID")
  // The BFF sends the part fields at the top level and calls the part id
  // `partID`; a nested `part` (the fake writer) already carries `id`.
  const payload =
    event.data.part === undefined
      ? { ...event.data, id: readString(event.data, "partID") }
      : event.data.part
  const part = readArtifactPart(payload)
  if (!messageID || !part) return messages

  const index = messages.findIndex((message) => message.id === messageID)
  if (index === -1) {
    return [
      ...messages,
      {
        id: messageID,
        sessionID: readString(event.data, "sessionID") ?? "",
        role: "assistant",
        parts: [part],
        created: event.created,
        status: "streaming",
      },
    ]
  }
  const message = messages[index]
  if (!message || message.parts.some((entry) => entry.id === part.id)) return messages
  return replaceMessage(messages, index, { ...message, parts: [...message.parts, part] })
}

function readMessageStatus(value: string | undefined): MessageStatus {
  if (value === "stopped" || value === "error" || value === "complete") return value
  return "complete"
}

function setMessageStatus(
  messages: Message[],
  messageID: string | undefined,
  status: MessageStatus,
): Message[] {
  let index = messageID
    ? messages.findIndex((message) => message.id === messageID)
    : lastStreamingIndex(messages)
  if (index === -1) index = lastStreamingIndex(messages)
  if (index === -1) return messages

  const message = messages[index]
  if (!message || message.status === status) return messages
  return replaceMessage(messages, index, { ...message, status })
}

function applyErrorEvent(messages: Message[], event: EventEnvelope): Message[] {
  const data = event.data
  const sessionID = readString(data, "sessionID") ?? ""
  const messageID = readString(data, "messageID")
  const errorID = `error-${event.id || String(event.created)}`

  // A structured session.error can carry the actual durable transcript part.
  // Use its id so the later completion snapshot updates the same card.
  const suppliedPart = event.type === EVENT.error ? readSnapshotPart(data.part) : null
  const canonical = suppliedPart?.type === "error" ? suppliedPart : null
  const errorPart: ErrorPart = canonical ?? {
    type: "error",
    id: errorID,
    message: readString(data, "message") ?? "",
  }
  if (!canonical) {
    const code = readString(data, "code")
    if (code) errorPart.code = code
    const retryable = readBoolean(data, "retryable")
    if (retryable !== undefined) errorPart.retryable = retryable
  }

  let index = messageID
    ? messages.findIndex((message) => message.id === messageID)
    : lastStreamingIndex(messages)
  if (index === -1) index = lastAssistantIndex(messages)

  if (index === -1) {
    const created: Message = {
      id: messageID ?? `error-${event.id || String(event.created)}`,
      sessionID,
      role: "assistant",
      parts: [errorPart],
      created: event.created,
      status: "error",
    }
    return [...messages, created]
  }

  const message = messages[index]
  if (!message) return messages
  if (message.parts.some((part) => part.id === errorPart.id)) return messages

  // A generic terminal notification must not stack a second error card;
  // distinct durable error parts, unlike summary events, are real transcript parts.
  if (!canonical && message.parts.some((part) => part.type === "error")) {
    if (message.status === "error") return messages
    return replaceMessage(messages, index, { ...message, status: "error" })
  }

  return replaceMessage(messages, index, {
    ...message,
    parts: [...message.parts, errorPart],
    status: "error",
  })
}

export function applyEvent(
  messages: Message[],
  event: EventEnvelope,
  locale: Locale = "en",
): Message[] {
  switch (event.type) {
    case EVENT.textDelta:
      return appendDelta(messages, event, "text")

    case EVENT.reasoningDelta:
      return appendDelta(messages, event, "reasoning")

    case EVENT.toolUpdated:
      return applyToolUpdated(messages, event)

    case EVENT.artifact:
      return applyArtifactEvent(messages, event)

    case EVENT.messageCompleted: {
      let messageID = readString(event.data, "messageID")
      let status = readString(event.data, "status")

      // Live backends send an authoritative message snapshot; its status is
      // what keeps an interrupted message `stopped` (spec 03). Its parts are
      // merged so tool results that arrived only in the snapshot survive.
      const snapshot = event.data.message
      let snapshotParts: Part[] = []
      if (snapshot !== null && typeof snapshot === "object") {
        const record = snapshot as Record<string, unknown>
        if (!messageID && typeof record.id === "string") messageID = record.id
        if (!status && typeof record.status === "string") status = record.status
        if (Array.isArray(record.parts)) {
          snapshotParts = record.parts
            .map(readSnapshotPart)
            .filter((part): part is Part => part !== null)
        }
      }

      let index = messageID
        ? messages.findIndex((message) => message.id === messageID)
        : lastStreamingIndex(messages)
      if (index === -1) index = lastStreamingIndex(messages)
      if (index === -1) return messages

      const message = messages[index]
      if (!message) return messages

      const nextStatus = readMessageStatus(status)
      const parts = mergeSnapshotParts(message.parts, snapshotParts)
      if (parts === message.parts && message.status === nextStatus) return messages

      return replaceMessage(messages, index, { ...message, parts, status: nextStatus })
    }

    case EVENT.interrupted:
      return setMessageStatus(messages, readString(event.data, "messageID"), "stopped")

    case EVENT.error:
    case EVENT.executionFailed:
      return applyErrorEvent(messages, event)

    case EVENT.fallbackNotice: {
      // Arrives by SSE after POST /prompt returned, so it cannot ride in
      // PromptResponse.notices; data has model refs, not text — localize here.
      const data = event.data
      const suffix = event.id || String(event.created)
      const id = `fallback-${suffix}`
      // A re-delivered event must not duplicate the system line.
      if (messages.some((message) => message.id === id)) return messages
      const model = readModelID(data.to)
      const note: Message = {
        id,
        sessionID: readString(data, "sessionID") ?? "",
        role: "system",
        parts: [
          {
            type: "text",
            id: `fallback-notice-${suffix}`,
            text: model
              ? translate(locale, "chat.fallback.notice", { model })
              : translate(locale, "chat.fallback.notice.plain"),
          },
        ],
        created: event.created,
        status: "complete",
      }
      return [...messages, note]
    }

    // Observability only: no transcript line; explicit no-op, not unknown.
    case EVENT.turnOutcome:
      return messages

    default:
      return messages
  }
}

/** Terminal events end a live run; the composer stops showing stop. */
export function isTerminalEvent(type: string): boolean {
  return (
    type === EVENT.messageCompleted ||
    type === EVENT.interrupted ||
    type === EVENT.error ||
    type === EVENT.executionFailed ||
    type === EVENT.executionSucceeded
  )
}
