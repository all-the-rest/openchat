/**
 * The chat page's composer dock: queued turns, connection notice, banner,
 * question forms, the permission card and the composer, in the page's
 * 768 px column. Extracted from `ChatPage` (spec 15 MV-09) purely to keep
 * that page module inside the 400-line gate once it gains the side-panel
 * wiring; the former footer block renders here unchanged.
 */
import type { ChatFileInfo } from "@openchat/contracts"
import { Suspense, lazy, useEffect } from "react"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { ErrorBanner } from "../components/ErrorBanner"
import { FirstRunGate } from "../onboarding/FirstRunGate"
import { Composer } from "./Composer"
import { consumeComposerFill, useComposerFill } from "./composerFill"
import { ConnectionNotice } from "./ConnectionNotice"
import type { FormsValue } from "./forms"
import { PermissionCard } from "./PermissionCard"
import type { PermissionValue } from "./permissions"
import { QueuedTurns } from "./QueuedTurns"
import { PausedComposerHint } from "./useChatPause"
import type { ChatSessionValue } from "./useChatSession"

/**
 * Question forms are rare, while the card's inputs are the largest single
 * addition to this route (FR-16). Its own chunk keeps the chat route inside
 * the bundle contract; the transcript renders before it resolves.
 */
const FormCard = lazy(() =>
  import("./FormCard").then((module) => ({ default: module.FormCard })),
)

export function ChatComposerDock({
  chat,
  forms,
  permission,
  sessionID,
  paused,
  bannerMessage,
  onDismissBanner,
  statusKey,
  editing,
  onCancelEdit,
  onSend,
  onStop,
  onAttachmentsChanged,
  storedFiles,
}: {
  chat: ChatSessionValue
  forms: FormsValue
  permission: PermissionValue
  sessionID: string
  paused: boolean
  bannerMessage: string | null
  onDismissBanner: () => void
  statusKey: MessageKey
  editing: { messageID: string; text: string } | null
  onCancelEdit: () => void
  onSend: (text: string) => Promise<void>
  onStop: () => void
  onAttachmentsChanged: () => void
  storedFiles?: readonly ChatFileInfo[]
}) {
  const t = useT()
  const fill = useComposerFill(sessionID)
  // The Composer applies a fill in its own effect of this commit (child
  // effects run first), then the request is dropped so a remount cannot
  // re-apply it over later edits. The stored draft keeps the text regardless.
  useEffect(() => {
    if (fill) consumeComposerFill(fill.nonce)
  }, [fill])
  return (
    <div className="shrink-0 border-t border-subtle bg-app ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
      <div className="mx-auto w-full max-w-[768px]">
        <QueuedTurns
          entries={chat.inbox}
          onCancel={(messageID) => void chat.cancelQueued(messageID)}
        />
        <ConnectionNotice />
        {bannerMessage ? (
          <ErrorBanner message={bannerMessage} onDismiss={onDismissBanner} />
        ) : null}
        <Suspense fallback={null}>
          {forms.forms.map((form) => (
            <FormCard key={form.id} form={form} value={forms} />
          ))}
        </Suspense>
        <PermissionCard value={permission} />
        {paused ? <PausedComposerHint /> : null}

        <FirstRunGate>
          <Composer
            onSend={onSend}
            onStop={onStop}
            running={chat.running}
            disabled={permission.pending}
            draftKey={sessionID}
            sessionID={sessionID}
            onAttachmentsChanged={onAttachmentsChanged}
            storedFiles={storedFiles}
            edit={editing}
            onCancelEdit={onCancelEdit}
            fillRequest={fill ? { text: fill.text, nonce: fill.nonce } : null}
          />
        </FirstRunGate>

        <p
          role="status"
          aria-live="polite"
          data-testid="chat-status"
          className="mt-1 px-2 text-xs text-muted"
        >
          {t(statusKey)}
        </p>
        {chat.queued ? (
          <p className="px-2 text-xs text-muted">{t("chat.queuedHint")}</p>
        ) : null}
      </div>
    </div>
  )
}
