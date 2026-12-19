import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router-dom"
import { messageText, type Message } from "@openchat/contracts"
import { api } from "../api/client"
import { PausedBadge, useChatPause } from "../chat/useChatPause"
import { useSurfaceOrNull } from "../code/SurfaceProvider"
import { ChatComposerDock } from "../chat/ChatComposerDock"
import { ChatHeaderActions } from "../chat/ChatHeaderActions"
import { ChatMenuSlot } from "../chat/ChatMenuSlot"
import { chatBannerMessage, chatStatusKey } from "../chat/chat-status"
import { CompletionPickers } from "../chat/CompletionPicker"
import { ContextMeter } from "../chat/ContextMeter"
import { clearDraft } from "../chat/drafts"
import { useForms } from "../chat/forms"
import { usePermissions } from "../chat/permissions"
import { useSessionSidePanel } from "../chat/useSessionSidePanel"
import { useSubagentRuns } from "../chat/useSubagentRuns"
import { UsagePanel } from "../chat/UsagePanel"
import { useSessions } from "../chat/sessions"
import { Transcript } from "../chat/Transcript"
import { useChatSession } from "../chat/useChatSession"
import { ChevronDownIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useReportPaletteChat } from "../palette/current-chat"

interface ChatLocationState {
  pendingPrompt?: unknown
}

/** Matches Tailwind's `sm`; at and above it the header fits on one row. */
const WIDE_QUERY = "(min-width: 640px)"
/** 340px sidebar + 320px rail + 768px main cap: the open rail leaves the header full width at/above this. */
const ROOMY_QUERY = "(min-width: 1428px)"

/** Side-panel views (MV-09) ride their own chunk; the hook stays static. */
const SessionSidePanelToggle = lazy(() =>
  import("../chat/SessionSidePanel").then((module) => ({ default: module.SessionSidePanelToggle })),
)
const SessionSidePanelLoadError = lazy(() =>
  import("../chat/SessionSidePanel").then((module) => ({ default: module.SessionSidePanelLoadError })),
)
const SessionSidePanelView = lazy(() =>
  import("../chat/SessionSidePanel").then((module) => ({ default: module.SessionSidePanelView })),
)
/** Subagent rows/status panel ride their own chunk like ChatMenu (#93). */
const SubagentRunList = lazy(() =>
  import("../chat/SubagentRunList").then((module) => ({ default: module.SubagentRunList })),
)
const SubagentStatus = lazy(() =>
  import("../chat/SubagentStatus").then((module) => ({ default: module.SubagentStatus })),
)

export interface ChatPageProps {
  /** Overrides the route param for the Companion conversation route (#69). */
  sessionID?: string
  /** `companion` suppresses the host session menu; CompanionProfile owns it. */
  sessionActions?: "session" | "companion"
  /** Replaces the whole header content (the Companion header cluster, #69). */
  header?: ReactNode
}

/**
 * The URL stays `/agent/:companionId` while the reused chat works on the
 * Companion's long-lived session. All chat logic reads `sessionId` below.
 */
export function ChatPage({ sessionID, sessionActions = "session", header }: ChatPageProps = {}) {
  const t = useT()
  const wide = useMediaQuery(WIDE_QUERY)
  const roomy = useMediaQuery(ROOMY_QUERY)
  const { sessionId: routeSessionId = "", messageId } = useParams()
  const sessionId = sessionID ?? routeSessionId
  const location = useLocation()
  const navigate = useNavigate()
  const { sessions, refresh: refreshSessions, rename, remove, setFlags } = useSessions()
  const { applyPaused, pauseWithdrawn, pauseRetryAfter } = useChatPause(sessionId)
  const surface = useSurfaceOrNull()
  const chat = useChatSession(sessionId, sessions.some((entry) => entry.id === sessionId && entry.paused))
  const subagents = useSubagentRuns(sessionId)
  const permission = usePermissions(sessionId)
  const forms = useForms(sessionId)
  const consumedFor = useRef<string | null>(null)
  const [filesVersion, setFilesVersion] = useState(0)
  const refreshFiles = useCallback(() => setFilesVersion((value) => value + 1), [])
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The side panel owns the files read; the heading is its focus fallback
  // for when deleting the last file unmounts the toggle (MV-09).
  const sidePanel = useSessionSidePanel({
    sessionID: sessionId,
    version: filesVersion,
    fallbackRef: headingRef,
  })
  const [editing, setEditing] = useState<{ messageID: string; text: string } | null>(null)
  const [branchError, setBranchError] = useState(false)

  const session = sessions.find((entry) => entry.id === sessionId)
  const title = session?.title || t("session.untitled")
  const parent = session?.parentID
    ? sessions.find((entry) => entry.id === session.parentID)
    : undefined
  // A fork is not a subagent chat: it links back through `branchOf`, never
  // through `parentID`, so the two back links cannot be confused.
  const branchParent = session?.branchOf
    ? sessions.find((entry) => entry.id === session.branchOf)
    : undefined

  /** Branches other chats made before each message of this session. */
  const branchCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of sessions) {
      if (entry.branchOf !== sessionId || !entry.branchBefore) continue
      counts.set(entry.branchBefore, (counts.get(entry.branchBefore) ?? 0) + 1)
    }
    return counts
  }, [sessions, sessionId])

  // Switching chats ends an edit; the composer loads the next draft itself.
  useEffect(() => {
    setEditing(null)
    setBranchError(false)
  }, [sessionId])

  // The palette's copy action needs the newest answer without owning the
  // transcript. Reporting a plain-text value keeps raw parts inside the route.
  const lastAnswer = useMemo(() => {
    for (let index = chat.messages.length - 1; index >= 0; index -= 1) {
      const message = chat.messages[index]
      if (message?.role !== "assistant") continue
      const text = messageText(message).trim()
      return text.length > 0 ? text : null
    }
    return null
  }, [chat.messages])

  useReportPaletteChat({ sessionID: sessionId, title, lastAnswer })

  const usage = chat.usage ?? session?.usage ?? null

  const pendingPrompt = (location.state as ChatLocationState | null)?.pendingPrompt

  useEffect(() => {
    if (consumedFor.current === sessionId) return
    if (typeof pendingPrompt !== "string" || pendingPrompt.trim().length === 0) return
    if (!chat.ready) return

    consumedFor.current = sessionId
    navigate(location.pathname, { replace: true, state: null })
    void chat
      .send(pendingPrompt)
      .then(refreshFiles)
      .catch(() => undefined)
  }, [pendingPrompt, sessionId, chat, navigate, location.pathname, refreshFiles])

  /** Forks before one message and returns the new session, or null on error. */
  const openBranch = useCallback(
    async (messageID: string) => {
      setBranchError(false)
      try {
        const forked = await api.forkSession(sessionId, messageID)
        // The sidebar and this page read branch metadata from the session
        // list, so the fork only renders as a branch after the refresh.
        await refreshSessions()
        return forked
      } catch {
        setBranchError(true)
        return null
      }
    },
    [sessionId, refreshSessions],
  )

  const branchMessage = useCallback(
    (message: Message) => {
      void openBranch(message.id).then((forked) => {
        if (forked) navigate(`/c/${forked.id}`)
      })
    },
    [openBranch, navigate],
  )

  const editMessage = useCallback((message: Message) => {
    const text = messageText(message)
    if (!text.trim()) return
    setBranchError(false)
    setEditing({ messageID: message.id, text })
  }, [])

  // Rename and delete go through the sessions provider, so the sidebar and
  // this heading read one list. Deleting the open chat returns home.
  const renameChat = useCallback(
    async (title: string) => {
      try {
        await rename(sessionId, title)
        return true
      } catch {
        return false
      }
    },
    [rename, sessionId],
  )

  // Flag writes go through the sessions provider; archiving goes home.
  // The live host has no pin flag, so the menu hides it there (MV-04).
  const applyFlags = useCallback(
    async (flags: { pinned?: boolean; archived?: boolean }, goHome = false) => {
      try {
        await setFlags(sessionId, flags)
        if (goHome) navigate("/")
        return true
      } catch {
        return false
      }
    },
    [setFlags, sessionId, navigate],
  )
  const setPinned = useCallback((pinned: boolean) => applyFlags({ pinned }), [applyFlags])
  const unarchiveChat = useCallback(() => applyFlags({ archived: false }), [applyFlags])
  const archiveChat = useCallback(() => applyFlags({ archived: true }, true), [applyFlags])

  const deleteChat = useCallback(async () => {
    try {
      await remove(sessionId)
      navigate("/")
      return true
    } catch {
      return false
    }
  }, [remove, sessionId, navigate])

  // Sending while editing forks first; the branch gets the edited text.
  const submit = useCallback(
    async (text: string) => {
      if (!editing) {
        await chat.send(text)
        return
      }
      const forked = await openBranch(editing.messageID)
      if (!forked) throw new Error("fork failed")
      setEditing(null)
      // The prefill lived in the old chat's draft key; it must not linger.
      clearDraft(sessionId)
      navigate(`/c/${forked.id}`, {
        state: { pendingPrompt: text } satisfies ChatLocationState,
      })
    },
    [editing, chat.send, openBranch, sessionId, navigate],
  )

  const statusKey = chatStatusKey(chat)

  const canRecover = !chat.loading && !chat.running

  const bannerMessage = chatBannerMessage(chat.error, branchError, t)

  // Editing/branching forks the session; an active run is not a safe boundary yet.
  const canBranch = !chat.running && !chat.loading

  // Same controls inline on desktop, behind the overflow trigger when narrow.
  // The open rail squeezes the main column (364px at 1024px) the same way, so
  // they take the overflow seat until 1428px restores the 768px cap (E2E-pinned).
  const squeezedByRail = sidePanel.open && sidePanel.presentation === "rail" && !roomy
  const secondaryControls = (
    <>
      <ContextMeter usage={chat.usage} />
      <UsagePanel report={usage} />
      <CompletionPickers />
    </>
  )

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-[52px] shrink-0 items-center gap-3 border-b border-subtle bg-app ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))]">
          {header ?? (
            <>
              <div className="min-w-0 flex-1">
                {branchParent ? (
                  <Link
                    to={`/c/${branchParent.id}`}
                    data-testid="branch-parent-link"
                    className="flex min-w-0 items-center gap-1 text-xs text-muted hover:text-base-content"
                  >
                    <ChevronDownIcon className="size-3 shrink-0 rotate-90" />
                    <span className="truncate">
                      {t("session.branchOf", {
                        title: branchParent.title || t("session.untitled"),
                      })}
                    </span>
                  </Link>
                ) : parent ? (
                  <Link
                    to={`/c/${parent.id}`}
                    data-testid="parent-link"
                    className="flex min-w-0 items-center gap-1 text-xs text-muted hover:text-base-content"
                  >
                    <ChevronDownIcon className="size-3 shrink-0 rotate-90" />
                    <span className="truncate">
                      {t("session.backToParent", {
                        title: parent.title || t("session.untitled"),
                      })}
                    </span>
                  </Link>
                ) : null}
                <h1
                  ref={headingRef}
                  tabIndex={-1}
                  className="truncate text-lg font-semibold outline-none"
                >
                  {title}
                  {session?.paused ? <PausedBadge /> : null}
                </h1>
              </div>
              {wide && !squeezedByRail ? secondaryControls : <ChatHeaderActions>{secondaryControls}</ChatHeaderActions>}
              <Suspense fallback={null}>
                <SessionSidePanelToggle panel={sidePanel} />
              </Suspense>
              {sessionActions === "session" ? (
                <ChatMenuSlot
                  shareSessionID={session?.id}
                  title={title}
                  created={session?.created}
                  messages={chat.messages}
                  onCompact={() => void chat.compactNow()}
                  compactDisabled={chat.running || chat.streaming}
                  onRename={renameChat}
                  onDelete={deleteChat}
                  pinned={session?.pinned ?? false}
                  pinSupported={surface?.serverMode !== "live"}
                  archived={session?.archived ?? false}
                  paused={session?.paused ?? false}
                  pauseSupported={surface?.serverMode !== "live" && !pauseWithdrawn}
                  pauseRetryAfter={pauseRetryAfter}
                  onSetPaused={applyPaused}
                  onSetPinned={setPinned}
                  onArchive={archiveChat}
                  onUnarchive={unarchiveChat}
                />
              ) : null}
              <Suspense fallback={null}>
                <SubagentStatus state={subagents} sessions={sessions} />
              </Suspense>
            </>
          )}
        </header>

        <Suspense fallback={null}>
          <SessionSidePanelLoadError panel={sidePanel} />
        </Suspense>

        <Transcript
          messages={chat.messages}
          loading={chat.loading}
          failed={chat.error === "load"}
          onRetry={() => void chat.reload()}
          compactions={chat.compactions}
          onRetryCompaction={(id) => void chat.retryCompaction(id)}
          compactionDisabled={chat.running || chat.streaming}
          highlightMessageID={messageId}
          onContinue={canRecover ? () => void chat.continueRun() : undefined}
          onRetryLast={
            canRecover && chat.canRetry && chat.lastAssistantStatus === "error"
              ? () => void chat.retryLast()
              : undefined
          }
          onEditMessage={canBranch ? editMessage : undefined}
          onBranchMessage={canBranch ? branchMessage : undefined}
          branchCounts={branchCounts}
          subagentRuns={
            <Suspense fallback={null}>
              <SubagentRunList jobs={subagents.jobs} sessions={sessions} sessionID={sessionId} />
            </Suspense>
          }
          onOpenDocument={sidePanel.openDocument}
        />

        <ChatComposerDock
          chat={chat}
          forms={forms}
          permission={permission}
          sessionID={sessionId}
          paused={session?.paused ?? false}
          bannerMessage={bannerMessage}
          onDismissBanner={() => {
            chat.clearError()
            setBranchError(false)
          }}
          statusKey={statusKey}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          onSend={submit}
          onStop={() => void chat.stop()}
          onAttachmentsChanged={refreshFiles}
        />
      </div>
      <Suspense fallback={null}>
        <SessionSidePanelView panel={sidePanel} />
      </Suspense>
    </div>
  )
}
