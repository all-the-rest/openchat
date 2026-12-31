import type { CompactionNotice, Message } from "@openchat/contracts"
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { DocumentPanelProvider } from "../artifacts/documentPanel"
import type { OpenDocument } from "../artifacts/documentPanel"
import { ChatHero } from "../components/ChatHero"
import { DiagnosticsLink } from "../components/DiagnosticsLink"
import { ArrowDownIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { CompactionSections } from "./CompactionSections"
import { MessageItem } from "./MessageItem"
import { TimeSeparator, timeSeparatorIndexes } from "./TimeSeparator"
import { TranscriptRow } from "./TranscriptRow"
import { useTranscriptWindow } from "./useTranscriptWindow"
import type { PageError } from "./message-pages"

export interface TranscriptProps {
  messages: Message[]
  loading: boolean
  failed: boolean
  onRetry: () => void
  nextBefore?: string | null
  olderLoading?: boolean
  olderError?: PageError | null
  historyError?: PageError | null
  onLoadOlder?: () => void
  /** Compaction attempts observed in this session, rendered as collapsed notes. */
  compactions?: CompactionNotice[]
  onRetryCompaction?: (id: string) => void
  /** True while a run streams; the host rejects a compaction with 409. */
  compactionDisabled?: boolean
  /** Shown under the last assistant message when it is not streaming. */
  onContinue?: () => void
  onRetryLast?: () => void
  /** User-message actions: edit (branch + send) and branch without editing. */
  onEditMessage?: (message: Message) => void
  onBranchMessage?: (message: Message) => void
  /** Branch count per user message id, read from the session list. */
  branchCounts?: ReadonlyMap<string, number>
  /** Deep link target: scrolls there and marks the message. */
  highlightMessageID?: string
  /** Delegated subagent rows shown below the parent transcript (#93). */
  subagentRuns?: ReactNode
  /** Opens a document part in the session side panel; absent = no Edit action. */
  onOpenDocument?: OpenDocument
}

const PIN_THRESHOLD = 64

export function Transcript({
  messages,
  loading,
  failed,
  onRetry,
  nextBefore = null, olderLoading = false, olderError = null, historyError = null, onLoadOlder,
  compactions = [],
  onRetryCompaction,
  compactionDisabled = false,
  onContinue,
  onRetryLast,
  onEditMessage,
  onBranchMessage,
  branchCounts,
  highlightMessageID,
  subagentRuns,
  onOpenDocument,
}: TranscriptProps) {
  const t = useT()
  const scrollRef = useRef<HTMLDivElement>(null)
  const pinnedRef = useRef(!highlightMessageID)
  const [pinned, setPinned] = useState(!highlightMessageID)
  const sessionID = messages[0]?.sessionID ?? null
  const sessionRef = useRef(sessionID)
  // Scroll position at which the pinned state last put the view at the bottom.
  // A smaller scrollTop in a layout effect means the reader scrolled away
  // before React's scroll handler ran; the growth-settle must not re-pin them.
  const pinnedTopRef = useRef(0)
  const [completed, setCompleted] = useState(false)
  const previousStreaming = useRef<Set<string>>(new Set())
  const windowed = useTranscriptWindow(
    messages,
    scrollRef,
    !loading && !failed,
    highlightMessageID,
  )

  const anyStreaming = messages.some((message) => message.status === "streaming")
  const separatorIndexes = useMemo(() => new Set(timeSeparatorIndexes(messages)), [messages])

  let lastAssistantID: string | null = null
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === "assistant") {
      lastAssistantID = message.id
      break
    }
  }

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    windowed.syncScroll(true)
    // Instant scroll; reduced motion is the default for a chat transcript.
    element.scrollTop = element.scrollHeight
    pinnedTopRef.current = element.scrollTop
    pinnedRef.current = true
    setPinned(true)
  }, [windowed.syncScroll])

  const handleScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    const next = distance < PIN_THRESHOLD
    if (next !== pinnedRef.current) {
      pinnedRef.current = next
      setPinned(next)
    }
    if (next) pinnedTopRef.current = element.scrollTop
    windowed.syncScroll(next)
  }, [windowed.syncScroll])

  // Windowing layout settle (#92): pinned stays at the bottom; an unpinned
  // reader is anchored to the first visible row across measurement and window
  // changes so streaming/measurement never move their place.
  useLayoutEffect(() => {
    if (loading || failed) return
    const element = scrollRef.current
    if (sessionRef.current !== sessionID) {
      sessionRef.current = sessionID
      pinnedTopRef.current = element?.scrollTop ?? 0
    } else if (
      pinnedRef.current &&
      element !== null &&
      element.scrollTop < pinnedTopRef.current - PIN_THRESHOLD
    ) {
      // The reader scrolled up just before this commit; honour that instead
      // of re-pinning on the content growth that triggered this layout pass.
      pinnedRef.current = false
      setPinned(false)
      windowed.syncScroll(false)
    } else if (pinnedRef.current) {
      windowed.syncScroll(true)
    }
    windowed.settleLayout(pinnedRef.current)
    if (pinnedRef.current && element !== null) {
      pinnedTopRef.current = element.scrollTop
    }
  }, [
    messages,
    loading,
    failed,
    sessionID,
    windowed.start,
    windowed.end,
    windowed.layoutTick,
    windowed.syncScroll,
    windowed.settleLayout,
  ])

  const scrolledHighlight = useRef<string | null>(null)

  // A deep link scrolls once, when the target first exists. Repeating it on
  // every message change would pin the reader to the linked message while the
  // rest of the session keeps streaming.
  useEffect(() => {
    if (!highlightMessageID || scrolledHighlight.current === highlightMessageID) return
    if (!messages.some((message) => message.id === highlightMessageID)) return
    // A highlight far outside the window first reveals its slice (#92).
    if (!windowed.reveal(highlightMessageID)) return
    const element = document.getElementById(`message-${highlightMessageID}`)
    if (!element) return
    scrolledHighlight.current = highlightMessageID
    element.scrollIntoView({ block: "center" })
    // Moving focus rather than only drawing a ring: a keyboard or screen-reader
    // user activating a search hit must land on what they followed.
    element.focus({ preventScroll: true })
    pinnedRef.current = false
    setPinned(false)
    windowed.syncScroll(false)
  }, [
    highlightMessageID,
    messages,
    windowed.start,
    windowed.end,
    windowed.reveal,
    windowed.syncScroll,
  ])

  // An empty session gets the same centred start as the landing page, so the
  // first impression does not depend on whether the chat already exists.
  const empty = !loading && !failed && messages.length === 0 && nextBefore === null

  const olderClick = useCallback(() => {
    pinnedRef.current = false
    setPinned(false)
    windowed.preserveAnchor()
    onLoadOlder?.()
  }, [windowed.preserveAnchor, onLoadOlder])

  // Search links may target an earlier page. Follow a bounded number of
  // opaque cursors, then leave the explicit Older button for further history.
  const deep = useRef({ target: highlightMessageID, count: 0, cursor: "" })
  useEffect(() => {
    if (deep.current.target !== highlightMessageID) deep.current = { target: highlightMessageID, count: 0, cursor: "" }
    if (!highlightMessageID || messages.some(message => message.id === highlightMessageID) || loading || failed || olderLoading || olderError || nextBefore === null || !onLoadOlder || deep.current.count >= 20 || deep.current.cursor === nextBefore) return
    deep.current.count += 1
    deep.current.cursor = nextBefore
    olderClick()
  }, [highlightMessageID, messages, loading, failed, olderLoading, olderError, nextBefore, onLoadOlder, olderClick])
  const failureText = (error: PageError | null) => t(error === "oversize" ? "chat.historyOversize" : error === "unsupported" ? "chat.historyUnsupported" : "chat.loadFailed")

  const lastMessage = messages[messages.length - 1]
  useEffect(() => {
    if (lastMessage?.role === "user") scrollToBottom()
  }, [lastMessage?.id, lastMessage?.role, scrollToBottom])

  useEffect(() => {
    const current = new Set(
      messages.filter((message) => message.status === "streaming").map((message) => message.id),
    )
    let finished = false
    for (const id of previousStreaming.current) {
      if (!current.has(id)) finished = true
    }
    const started = current.size > 0 && previousStreaming.current.size === 0
    previousStreaming.current = current
    if (finished) setCompleted(true)
    else if (started) setCompleted(false)
  }, [messages])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        data-testid="transcript"
        role="log"
        aria-label={t("chat.transcript")}
        aria-live={anyStreaming ? "off" : "polite"}
        aria-relevant="additions text"
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <h2 className="sr-only">{t("chat.transcript")}</h2>
        <div
          data-testid="transcript-body"
          className={`mx-auto flex w-full max-w-[768px] flex-col gap-6 px-4 py-6 ${
            empty ? "min-h-full justify-center" : ""
          }`.trim()}
        >
          {!loading && !failed && nextBefore !== null && onLoadOlder ? (
            <div className="flex flex-col items-center gap-2 text-sm text-secondary">
              <button type="button" data-testid="chat-history-older" onClick={olderClick} disabled={olderLoading} className="btn btn-sm pointer-coarse:min-h-11">
                {t(olderLoading ? "chat.historyLoading" : olderError ? "chat.retry" : "chat.historyOlder")}
              </button>
              {olderError ? <p role="status">{failureText(olderError)}</p> : null}
            </div>
          ) : null}
          {highlightMessageID && !loading && !failed && !messages.some(message => message.id === highlightMessageID) ? (
            <p role="status" className="text-sm text-secondary">{t(nextBefore !== null ? "chat.historyTargetPending" : "chat.historyTargetMissing")}</p>
          ) : null}
          {loading ? (
            <div className="flex flex-col gap-3" aria-hidden="true">
              <div className="skeleton h-4 w-2/3" />
              <div className="skeleton h-4 w-1/2" />
              <div className="skeleton h-4 w-3/5" />
            </div>
          ) : failed ? (
            <div className="flex flex-col items-start gap-2 text-sm text-secondary">
              <p>{failureText(historyError)}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={onRetry} className="btn btn-sm pointer-coarse:min-h-11">
                  {t("chat.retry")}
                </button>
                <DiagnosticsLink />
              </div>
            </div>
          ) : messages.length === 0 ? (
            empty ? <ChatHero level="h2" /> : null
          ) : (
            <div data-testid="transcript-messages" className="flex flex-col gap-6">
              <DocumentPanelProvider onOpen={onOpenDocument ?? null}>
                {windowed.start > 0 ? (
                  <div
                    aria-hidden="true"
                    data-transcript-spacer="top"
                    style={{ height: windowed.topHeight }}
                  />
                ) : null}
                {messages.slice(windowed.start, windowed.end).map((message, offset) => {
                  const absolute = windowed.start + offset
                  const position = absolute + 1
                  return (
                    <Fragment key={message.id}>
                      {separatorIndexes.has(absolute) ? (
                        <TimeSeparator created={message.created} />
                      ) : null}
                      <TranscriptRow id={message.id} onHeight={windowed.recordHeight}>
                        <MessageItem
                          message={message}
                          highlighted={message.id === highlightMessageID}
                          position={position}
                          setSize={messages.length}
                          onContinue={
                            !anyStreaming &&
                            message.role === "assistant" &&
                            message.id === lastAssistantID
                              ? onContinue
                              : undefined
                          }
                          onRetry={
                            !anyStreaming &&
                            message.role === "assistant" &&
                            message.id === lastAssistantID
                              ? onRetryLast
                              : undefined
                          }
                          onEdit={message.role === "user" ? onEditMessage : undefined}
                          onBranch={message.role === "user" ? onBranchMessage : undefined}
                          branchCount={branchCounts?.get(message.id) ?? 0}
                        />
                      </TranscriptRow>
                    </Fragment>
                  )
                })}
                {windowed.end < messages.length ? (
                  <div
                    aria-hidden="true"
                    data-transcript-spacer="bottom"
                    style={{ height: windowed.bottomHeight }}
                  />
                ) : null}
              </DocumentPanelProvider>
            </div>
          )}
          {!loading && !failed ? subagentRuns : null}
          {!loading && !failed ? (
            <CompactionSections
              notices={compactions}
              onRetry={onRetryCompaction}
              disabled={compactionDisabled}
            />
          ) : null}
        </div>
      </div>

      {!pinned ? (
        <button
          type="button"
          data-testid="jump-latest"
          onClick={scrollToBottom}
          aria-label={t("chat.jumpToLatest")}
          title={t("chat.jumpToLatest")}
          className="btn btn-circle btn-sm absolute bottom-6 left-1/2 z-10 -translate-x-1/2 border border-strong bg-elevated text-base-content shadow-lg pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          <ArrowDownIcon className="size-4" />
        </button>
      ) : null}

      <span role="status" aria-live="polite" className="sr-only">
        {completed ? t("chat.answerComplete") : ""}
      </span>
    </div>
  )
}
