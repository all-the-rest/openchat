import { messageText, type Message } from "@openchat/contracts"
import { memo, useEffect, useId, useRef, useState } from "react"
import { api } from "../api/client"
import { CopyIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { copyText } from "../lib/clipboard"
import { MessagePart } from "../render/MessagePart"
import { isImageFileName, parseAttachmentReferences } from "./attachment-ref"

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

  return (
    <div className={`flex items-center gap-1 ${align === "end" ? "justify-end" : ""}`.trim()}>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={t("chat.copyMessage")}
        title={t("chat.copyMessage")}
        className="btn btn-ghost btn-xs btn-square text-muted"
      >
        <CopyIcon className="size-3.5" />
      </button>
      {onContinue ? (
        <button type="button" onClick={onContinue} className="btn btn-ghost btn-xs">
          {t("chat.continue")}
        </button>
      ) : null}
      {onRetry ? (
        <button type="button" onClick={onRetry} className="btn btn-ghost btn-xs">
          {t("chat.retryLast")}
        </button>
      ) : null}
      {onEdit ? (
        <button
          type="button"
          data-testid="message-edit"
          onClick={() => onEdit(message)}
          className="btn btn-ghost btn-xs"
        >
          {t("chat.editMessage")}
        </button>
      ) : null}
      {onBranch ? (
        <button
          type="button"
          data-testid="message-branch"
          onClick={() => onBranch(message)}
          className="btn btn-ghost btn-xs"
        >
          {t("chat.branchMessage")}
        </button>
      ) : null}
      {branchCount ? (
        <span data-testid="message-branch-count" className="text-xs text-muted">
          {t("chat.branchCount", { count: branchCount })}
        </span>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? t("chat.copied") : ""}
      </span>
    </div>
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
    return (
      <p
        id={`message-${message.id}`}
        data-highlighted={highlighted ? "true" : undefined}
        tabIndex={highlighted ? -1 : undefined}
        className={`my-3 rounded-row text-center text-xs text-muted ${
          highlighted ? "ring-2 ring-primary" : ""
        }`}
      >
        {messageText(message)}
      </p>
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
                <MessagePart key={part.id} part={part} streaming={false} sessionID={message.sessionID} />
              ),
            )}
          </div>
        </div>
      ) : (
        <div className="flex w-full min-w-0 flex-col gap-2">
          {message.parts.map((part) => (
            <MessagePart key={part.id} part={part} streaming={streaming} sessionID={message.sessionID} />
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
