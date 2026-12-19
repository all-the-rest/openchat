import { useEffect, useState } from "react"
import { useParams } from "react-router-dom"
import type { SharedChat } from "@openchat/contracts"
import { shareApi, type ShareApi } from "../api/share"
import { ApiError } from "../api/transport"
import { useI18n } from "../i18n/provider"
import { Markdown } from "../render/Markdown"

type State =
  | { kind: "loading" }
  | { kind: "ready"; chat: SharedChat }
  | { kind: "unknown" }
  | { kind: "failed" }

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
    return (
      <main className="mx-auto w-full max-w-[768px] px-4 py-10" data-testid="shared-chat-unavailable">
        <h1 className="text-xl font-semibold">
          {t(state.kind === "unknown" ? "share.unknownTitle" : "share.loadFailed")}
        </h1>
        {state.kind === "unknown" ? (
          <p className="mt-2 text-sm text-secondary">{t("share.unknownBody")}</p>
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
  return (
    <main className="mx-auto w-full max-w-[768px] px-4 py-10" data-testid="shared-chat">
      <header className="border-b border-subtle pb-4">
        <h1 className="text-xl font-semibold">{chat.title}</h1>
        <p className="mt-1 text-xs text-muted" data-testid="shared-chat-expiry">
          {t("share.expiresNote", { date: date(chat.expiresAt) })}
        </p>
        <p className="mt-1 text-xs text-muted">{t("share.readOnly")}</p>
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
