import type { CSSProperties } from "react"
import { useEffect, useState } from "react"
import { useParams } from "react-router-dom"
import type { SharedChat } from "@openchat/contracts"
import { shareApi, type ShareApi } from "../api/share"
import { ApiError } from "../api/transport"
import { useI18n } from "../i18n/provider"
import { Markdown } from "../render/Markdown"
import { RuneSurface } from "../rune/RuneSurface"

type State =
  | { kind: "loading" }
  | { kind: "ready"; chat: SharedChat }
  | { kind: "unknown" }
  | { kind: "failed" }

// Narrowest 288 pt column: `mx-auto w-full max-w-[768px] px-4 py-10` at a
// 320 px viewport (`py-10` is vertical only). Mirrored in
// `shared_chat_readonly_note_copy.rs`: 22 conservative code-point columns =
// 13.09 pt/col ≥ one full-width 13 px glyph advance for `text-xs`, and in
// `shared_chat_unknown_body_copy.rs`: 20 conservative code-point columns =
// 14.40 pt/col ≥ one full-width 14 px glyph advance for `text-sm`.
const NOTE_COLUMNS = 22
const NOTE_LINE = 17 // --text-xs--line-height: 1.0625rem
export const SHARED_CHAT_READONLY_NOTE_COPY_MIN_SEAT = 17
export const SHARED_CHAT_READONLY_NOTE_COPY_MAX_SEAT = 160
const BODY_COLUMNS = 20
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
export const SHARED_CHAT_UNKNOWN_BODY_COPY_MIN_SEAT = 20
export const SHARED_CHAT_UNKNOWN_BODY_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `shared_chat_readonly_note_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function sharedChatReadonlyNoteCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > SHARED_CHAT_READONLY_NOTE_COPY_MAX_SEAT ? null : Math.max(SHARED_CHAT_READONLY_NOTE_COPY_MIN_SEAT, required)
}

/** Exact canvas height mirrored by `host_seat` in `shared_chat_unknown_body_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function sharedChatUnknownBodyCopySeat(bodyText: string): number | null {
  const required = BODY_LINE * Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return required > SHARED_CHAT_UNKNOWN_BODY_COPY_MAX_SEAT ? null : Math.max(SHARED_CHAT_UNKNOWN_BODY_COPY_MIN_SEAT, required)
}

/**
 * The anonymous view of a shared chat (#58): `/shared/<token>` outside the
 * protected shell. It renders text turns read-only - no composer, no tools,
 * no attachments - and never asks for a login.
 */
export function SharedChatPage({ client = shareApi }: { client?: Pick<ShareApi, "sharedChat"> }) {
  const { token } = useParams()
  const { t, locale } = useI18n()
  const [state, setState] = useState<State>({ kind: "loading" })
  const [attempt, setAttempt] = useState(0)
  const [title, setTitle] = useState<string | null>(null)

  useEffect(() => {
    if (!token) {
      setState({ kind: "unknown" })
      return
    }
    let active = true
    setState({ kind: "loading" })
    client.sharedChat(token).then(
      (chat) => {
        if (active) setState({ kind: "ready", chat })
      },
      (error: unknown) => {
        if (!active) return
        setState({
          kind: error instanceof ApiError && error.status === 404 ? "unknown" : "failed",
        })
      },
    )
    return () => {
      active = false
    }
  }, [client, token, attempt])

  useEffect(() => {
    if (state.kind === "ready") setTitle(state.chat.title)
    else if (state.kind === "unknown") setTitle(t("share.unknownTitle"))
  }, [state, t])

  useEffect(() => {
    if (title === null) return
    document.title = title
  }, [title])

  const date = (epoch: number) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(epoch)

  if (state.kind === "loading") {
    return (
      <main className="mx-auto w-full max-w-[768px] px-4 py-10" data-testid="shared-chat-loading">
        <p className="text-sm text-secondary">{t("share.loading")}</p>
      </main>
    )
  }

  if (state.kind === "unknown" || state.kind === "failed") {
    const bodyText = state.kind === "unknown" ? t("share.unknownBody") : null
    const bodySeat = bodyText === null ? null : sharedChatUnknownBodyCopySeat(bodyText)
    const bodySeatStyle = { "--shared-chat-unknown-body-copy-seat": `${bodySeat ?? 0}px` } as CSSProperties
    return (
      <main className="mx-auto w-full max-w-[768px] px-4 py-10" data-testid="shared-chat-unavailable">
        <h1 className="text-xl font-semibold">
          {t(state.kind === "unknown" ? "share.unknownTitle" : "share.loadFailed")}
        </h1>
        {bodyText !== null ? (
          <div
            className={bodySeat === null ? "mt-2" : "relative mt-2 min-h-[var(--shared-chat-unknown-body-copy-seat)]"}
            style={bodySeatStyle}
          >
            <p className="text-sm text-secondary break-words">{bodyText}</p>
            {bodySeat === null ? null : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[var(--shared-chat-unknown-body-copy-seat)]"
              >
                <RuneSurface
                  island="openchat-shared-chat-unknown-body-copy"
                  props={{ bodyText, seat: bodySeat }}
                  className="h-[var(--shared-chat-unknown-body-copy-seat)] w-full"
                />
              </div>
            )}
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-sm mt-4 min-h-11 pointer-coarse:min-h-11"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("share.retry")}
          </button>
        )}
      </main>
    )
  }

  const { chat } = state
  const noteText = t("share.readOnly")
  const noteSeat = sharedChatReadonlyNoteCopySeat(noteText)
  const noteSeatStyle = { "--shared-chat-readonly-note-copy-seat": `${noteSeat ?? 0}px` } as CSSProperties
  return (
    <main className="mx-auto w-full max-w-[768px] px-4 py-10" data-testid="shared-chat">
      <header className="border-b border-subtle pb-4">
        <h1 className="text-xl font-semibold">{chat.title}</h1>
        <p className="mt-1 text-xs text-muted" data-testid="shared-chat-expiry">
          {t("share.expiresNote", { date: date(chat.expiresAt) })}
        </p>
        <div
          className={noteSeat === null ? "mt-1" : "relative mt-1 min-h-[var(--shared-chat-readonly-note-copy-seat)]"}
          style={noteSeatStyle}
        >
          <p className="text-xs text-muted break-words">{noteText}</p>
          {noteSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--shared-chat-readonly-note-copy-seat)]"
            >
              <RuneSurface
                island="openchat-shared-chat-readonly-note-copy"
                props={{ noteText, seat: noteSeat }}
                className="h-[var(--shared-chat-readonly-note-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      </header>
      <ol className="mt-6 flex flex-col gap-6">
        {chat.messages.map((message) => (
          <li key={message.id} data-testid={`shared-message-${message.id}`}>
            <p className="mb-1 text-xs font-semibold text-secondary">
              {t(message.role === "user" ? "share.roleUser" : "share.roleAssistant")}
            </p>
            <div className="text-sm">
              <Markdown text={message.text} />
            </div>
          </li>
        ))}
      </ol>
    </main>
  )
}
