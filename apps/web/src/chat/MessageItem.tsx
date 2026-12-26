import { messageText, type Message } from "@openchat/contracts"
import { memo, useEffect, useId, useRef, useState, type CSSProperties } from "react"
import { api } from "../api/client"
import { useT } from "../i18n/provider"
import { copyText } from "../lib/clipboard"
import { MessagePart } from "../render/MessagePart"
import { RuneSurface } from "../rune/RuneSurface"
import type { RuneActionEvent } from "../rune/events"
import { isImageFileName, parseAttachmentReferences } from "./attachment-ref"

/** One intent the `openchat-message-actions` island can emit. */
type ActionID = "copy" | "continue" | "retry" | "edit" | "branch"

/** The island's intent, or null for anything else it may bubble. */
function actionID(event: RuneActionEvent): ActionID | null {
  if (Object.keys(event.payload).length !== 0) return null
  switch (event.action) {
    case "copy":
    case "continue":
    case "retry":
    case "edit":
    case "branch":
      return event.action
    default:
      return null
  }
}

function MessageActions({
  message,
  align,
  onContinue,
  onRetry,
  onEdit,
  onBranch,
  branchCount,
}: {
  message: Message
  align: "start" | "end"
  onContinue?: () => void
  onRetry?: () => void
  onEdit?: (message: Message) => void
  onBranch?: (message: Message) => void
  branchCount?: number
}) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current)
    }
  }, [])

  const copy = async () => {
    const ok = await copyText(messageText(message))
    if (!ok) return
    setCopied(true)
    if (timer.current !== undefined) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 2000)
  }

  // The row is the Rune island `openchat-message-actions` (#165, #261). The
  // host keeps the clipboard, the handlers, the branch count and the catalogue:
  // the island renders the actions and emits one intent per press. Its status
  // node is the `aria-live` announcement, so the copied state stays here and
  // only the localized text goes in.
  const actions: Array<{ id: ActionID; label: string }> = [
    { id: "copy", label: t("chat.copyMessage") },
  ]
  if (onContinue) actions.push({ id: "continue", label: t("chat.continue") })
  if (onRetry) actions.push({ id: "retry", label: t("chat.retryLast") })
  if (onEdit) actions.push({ id: "edit", label: t("chat.editMessage") })
  if (onBranch) actions.push({ id: "branch", label: t("chat.branchMessage") })

  const onAction = (event: RuneActionEvent) => {
    switch (actionID(event)) {
      case "copy":
        void copy()
        break
      case "continue":
        onContinue?.()
        break
      case "retry":
        onRetry?.()
        break
      case "edit":
        onEdit?.(message)
        break
      case "branch":
        onBranch?.(message)
        break
    }
  }

  return (
    <RuneSurface
      island="openchat-message-actions"
      props={{
        align: align === "end" ? "end" : "start",
        actions,
        branchCountText: branchCount ? t("chat.branchCount", { count: branchCount }) : null,
        copiedText: copied ? t("chat.copied") : "",
      }}
      onChange={onAction}
      // One btn-xs row (24px), full article width so the island can align
      // itself to either edge.
      className="h-6 w-full"
    />
  )
}

/**
 * One attached image, served by the BFF as an attachment (#192). It is an
 * `<img>` even for SVG: an image context runs no script and loads no external
 * document. A failed load falls back to the plain download link.
 */
function AttachmentImage({ sessionID, name }: { sessionID: string; name: string }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const url = api.chatFileDownloadUrl(sessionID, name)
  if (failed) {
    return (
      <a href={url} download={name} className="link link-primary text-xs">
        {name}
      </a>
    )
  }
  return (
    <a
      href={url}
      download={name}
      aria-label={t("files.downloadLabel", { name })}
      className="inline-flex"
    >
      <img
        src={url}
        alt={name}
        loading="lazy"
        decoding="async"
        data-testid="message-attachment-image"
        className="max-h-64 max-w-full rounded-card border border-subtle"
        onError={() => setFailed(true)}
      />
    </a>
  )
}

function AttachmentPreviews({
  sessionID,
  names,
}: {
  sessionID: string
  names: readonly string[]
}) {
  return (
    <ul data-testid="message-attachments" className="flex flex-wrap items-start gap-2">
      {names.map((name) => (
        <li key={name}>
          {isImageFileName(name) ? (
            <AttachmentImage sessionID={sessionID} name={name} />
          ) : (
            <span className="badge badge-ghost badge-sm" data-testid="message-attachment-file">
              {name}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/**
 * A user text part: the prompt, plus previews for the file block the composer
 * appended. Only a block whose paths match this session is split off, so a
 * pasted lookalike stays ordinary text.
 */
function UserText({ text, sessionID }: { text: string; sessionID: string }) {
  const block = parseAttachmentReferences(text, sessionID)
  if (!block) {
    return <p className="whitespace-pre-wrap break-words text-chat">{text}</p>
  }
  return (
    <>
      {block.prompt ? (
        <p className="whitespace-pre-wrap break-words text-chat">{block.prompt}</p>
      ) : null}
      <AttachmentPreviews sessionID={sessionID} names={block.names} />
    </>
  )
}

/** Seat constants mirrored by `apps/web-rune/src/system_message.rs`. */
const WRAP_COLUMNS = 80 // conservative ~9.2 px per glyph at 12 px, covers wide/CJK text
const LINE_HEIGHT = 16 // text-xs-line
const SEAT_SLACK = 4
const MIN_SEAT = 20
// ~99 wrapped lines (~7 900 characters), above every host-generated notice.
const MAX_SEAT = 1600

/** Explicit canvas seat for the system notice: wrapped lines × 16 px + 4 px. */
export function systemMessageSeat(text: string): number {
  const lines = text
    .split("\n")
    .reduce((total, line) => total + Math.max(1, Math.ceil([...line].length / WRAP_COLUMNS)), 0)
  return Math.min(MAX_SEAT, Math.max(MIN_SEAT, lines * LINE_HEIGHT + SEAT_SLACK))
}

export const MessageItem = memo(function MessageItem({
  message,
  onContinue,
  onRetry,
  onEdit,
  onBranch,
  branchCount = 0,
  highlighted = false,
  position,
  setSize,
}: {
  message: Message
  onContinue?: () => void
  onRetry?: () => void
  /** Edit this user message; submitting creates a branch from it. */
  onEdit?: (message: Message) => void
  /** Create a branch before this user message without editing it. */
  onBranch?: (message: Message) => void
  /** Branches other chats made before this message. */
  branchCount?: number
  /** A search result or deep link points at this message. */
  highlighted?: boolean
  /** Position in the full transcript (#92 windowing keeps screen-reader order). */
  position?: number
  setSize?: number
}) {
  const t = useT()
  const headingID = useId()
  const streaming = message.status === "streaming"
  const isUser = message.role === "user"

  if (message.role === "system") {
    const text = messageText(message)
    const seat = systemMessageSeat(text)
    const seatStyle = { "--system-message-seat": `${seat}px` } as CSSProperties
    return (
      <div
        id={`message-${message.id}`}
        data-highlighted={highlighted ? "true" : undefined}
        tabIndex={highlighted ? -1 : undefined}
        className={`my-3 rounded-row ${highlighted ? "ring-2 ring-primary" : ""}`}
      >
        <span className="sr-only">{text}</span>
        <span aria-hidden="true" className="block w-full" style={seatStyle}>
          <RuneSurface
            island="openchat-system-message"
            props={{ text, highlighted, seat }}
            className="h-[var(--system-message-seat)] w-full"
          />
        </span>
      </div>
    )
  }

  return (
    <article
      id={`message-${message.id}`}
      data-testid={`message-${message.role}`}
      aria-labelledby={headingID}
      aria-posinset={position}
      aria-setsize={setSize}
      data-highlighted={highlighted ? "true" : undefined}
      tabIndex={highlighted ? -1 : undefined}
      className={`flex flex-col gap-1 rounded-row ${
        highlighted ? "ring-2 ring-primary" : ""
      }`}
    >
      <h4 id={headingID} className="sr-only">
        {isUser ? t("chat.youSaid") : t("chat.assistantSaid")}
      </h4>

      {isUser ? (
        <div className="max-w-[85%] self-end rounded-bubble bg-bubble-user px-4 py-2.5 text-bubble-user-text">
          <div className="flex flex-col gap-1">
            {message.parts.map((part) =>
              part.type === "text" ? (
                <UserText key={part.id} text={part.text} sessionID={message.sessionID} />
              ) : (
                <MessagePart key={part.id} part={part} streaming={false} />
              ),
            )}
          </div>
        </div>
      ) : (
        <div className="flex w-full min-w-0 flex-col gap-2">
          {message.parts.map((part) => (
            <MessagePart key={part.id} part={part} streaming={streaming} />
          ))}
          {streaming ? (
            <span
              aria-hidden="true"
              className="inline-block h-4 w-2 animate-pulse rounded-sm bg-current opacity-60 motion-reduce:animate-none"
            />
          ) : null}
        </div>
      )}

      <MessageActions
        message={message}
        align={isUser ? "end" : "start"}
        onContinue={isUser ? undefined : onContinue}
        onRetry={isUser ? undefined : onRetry}
        onEdit={isUser ? onEdit : undefined}
        onBranch={isUser ? onBranch : undefined}
        branchCount={isUser ? branchCount : undefined}
      />
    </article>
  )
})
