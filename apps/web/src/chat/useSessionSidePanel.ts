/**
 * State for the session side panel (spec 15 MV-09): the open flag, the
 * breakpoint seat and the shared `useChatFiles` read. Kept separate from
 * the toggle/view components (`SessionSidePanel.tsx`, lazy-loaded by
 * `ChatPage` like `ChatMenu`) so the panel JSX does not grow the ChatPage
 * chunk past its bundle-contract ceiling.
 *
 * Seats (Tailwind `lg`/`sm`, as `AppShell`/`AddMenu` already use them):
 * - ≥1024 px: a non-modal right rail column beside the main column. It
 *   pushes layout — the transcript column keeps its 768 px cap and simply
 *   gets what's left (340 px sidebar + 320 px rail leave 364 px at exactly
 *   1024 px, 620 px at 1280 px).
 * - 640–1023 px: a full-height modal sheet over the thread, with backdrop.
 * - <640 px: a full-screen modal sheet with a back affordance.
 *
 * Focus adjudications (spec 09, spec 15 MV-09):
 * - Open moves focus to the panel heading in every seat (the
 *   `ChatHeaderActions` revealed-panel precedent, targeting the heading
 *   rather than a download/delete control), and re-seats it when the
 *   presentation crosses while open (the AddMenu sheet precedent).
 * - Sheet seats are modal dialogs (ArchiveSessionDialog): Tab is trapped,
 *   Escape/backdrop/close restore focus to the toggle.
 * - The rail is a layout column, not a popover: no trap, no outside-close,
 *   and Escape only closes it when focus is inside the panel (so Escape in
 *   the composer keeps its own meaning). Close restores focus to the toggle.
 * - Deleting the last file removes the toggle itself; the panel then closes
 *   and focus lands on the chat heading (ChatPage's fallback ref) instead of
 *   <body> — the displaced-only fallback the shell uses for its drawer.
 *   Displaced-only means exactly that: the heading takes focus only when
 *   focus was lost to the unmounting panel/dialog (or sits on <body>), never
 *   stolen from live focus elsewhere (e.g. the composer during the reload
 *   window after a delete). The same rule settles a session switch that
 *   force-closes the panel: focus inside the closing panel (dialog
 *   included) lands on the new chat's heading — the stable target, since
 *   the new chat's toggle may not exist while its read is in flight.
 * - The transcript element is never remounted or scrolled by this module;
 *   opening/closing only adds or removes a sibling column/overlay.
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react"
import type { KeyboardEvent as ReactKeyboardEvent } from "react"
import type { DocumentOpenTarget } from "../artifacts/documentPanel"
import { useDocumentEditor } from "../artifacts/useDocumentEditor"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useChatFiles } from "./useChatFiles"

export type SessionSidePanelPresentation = "rail" | "sheet" | "fullscreen"
/** One seat, two views: the chat's files or the document editor. */
export type SessionSidePanelViewName = "files" | "document"

/** Desktop seat first (`lg`), then the tablet sheet (`sm`); below that, full-screen. */
const RAIL_QUERY = "(min-width: 1024px)"
const SHEET_QUERY = "(min-width: 640px)"

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useSessionSidePanel({
  sessionID,
  version = 0,
  fallbackRef,
}: {
  sessionID: string
  /** Bumped by the page after an upload or a send; forwarded to the files read. */
  version?: number
  /** Where focus lands when the toggle itself unmounts (the chat heading). */
  fallbackRef?: RefObject<HTMLElement | null>
}) {
  const files = useChatFiles(sessionID, version)
  const editor = useDocumentEditor({ sessionID })
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<SessionSidePanelViewName>("files")
  // Inline close confirmation while the editor has unsaved text (spec 14 P-06).
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const pendingOpenRef = useRef<{ target: DocumentOpenTarget; trigger: HTMLElement | null } | null>(
    null,
  )
  const panelRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const panelID = useId()
  const titleID = useId()
  const rail = useMediaQuery(RAIL_QUERY)
  const wide = useMediaQuery(SHEET_QUERY)
  const presentation: SessionSidePanelPresentation = rail ? "rail" : wide ? "sheet" : "fullscreen"

  // The read for *this* session: a stale response from the previous chat
  // must not resurrect a toggle under the new one (the ChatFiles guard).
  const loaded = files.data !== null && files.loadedSession === sessionID
  const count = loaded ? (files.data?.files.length ?? 0) : 0
  // A document target keeps the toggle alive even when the chat has no files.
  const showToggle = editor.target !== null || (loaded && count > 0)

  const hidePanel = useCallback(
    (restoreFocus: boolean) => {
      setOpen(false)
      setDiscardPrompt(false)
      pendingOpenRef.current = null
      if (!restoreFocus) return
      // The Edit action that opened the editor is the honest return target;
      // the toggle is the next best seat, the heading the last fallback.
      const trigger = triggerRef.current
      triggerRef.current = null
      if (trigger?.isConnected) trigger.focus()
      else if (toggleRef.current) toggleRef.current.focus()
      else fallbackRef?.current?.focus()
    },
    [fallbackRef],
  )

  /** A user-initiated close: never discards unsaved text without an answer. */
  const closePanel = useCallback(
    (restoreFocus: boolean) => {
      if (view === "document" && editor.dirty) {
        setDiscardPrompt(true)
        return
      }
      hidePanel(restoreFocus)
    },
    [view, editor.dirty, hidePanel],
  )

  const onToggle = useCallback(() => {
    if (!open) {
      triggerRef.current = toggleRef.current
      setOpen(true)
      return
    }
    // The toggle folds the panel away; a draft survives and comes back.
    hidePanel(false)
  }, [open, hidePanel])

  /** Opens (or returns to) the document view for one transcript part. */
  const openDocument = useCallback(
    (target: DocumentOpenTarget) => {
      const active = globalThis.document.activeElement
      const trigger = active instanceof HTMLElement ? active : null
      const sameLineage = editor.target?.documentID === target.documentID
      // A dirty draft is never dropped silently by opening another document:
      // the same Discard/Keep-editing question as a close comes first.
      if (editor.dirty && !sameLineage) {
        pendingOpenRef.current = { target, trigger }
        setView("document")
        setDiscardPrompt(true)
        setOpen(true)
        return
      }
      triggerRef.current = trigger
      // A prompt that is no longer shown must not leave a pending open behind:
      // a later Discard would otherwise open a document the user dismissed.
      pendingOpenRef.current = null
      editor.open(target)
      setView("document")
      setDiscardPrompt(false)
      setOpen(true)
    },
    [editor.dirty, editor.target, editor.open],
  )

  const showFiles = useCallback(() => setView("files"), [])

  const discardAndClose = useCallback(() => {
    editor.discard()
    const pending = pendingOpenRef.current
    pendingOpenRef.current = null
    setDiscardPrompt(false)
    if (pending) {
      triggerRef.current = pending.trigger
      editor.open(pending.target)
      setView("document")
      setOpen(true)
      return
    }
    hidePanel(true)
  }, [editor.discard, editor.open, hidePanel])

  const keepEditing = useCallback(() => {
    pendingOpenRef.current = null
    setDiscardPrompt(false)
    const field = panelRef.current?.querySelector<HTMLTextAreaElement>("textarea")
    if (field) field.focus()
    else headingRef.current?.focus()
  }, [])

  // Displaced-only focus settlement: move focus to `target` only when it
  // is lost to an unmount in progress — nowhere (<body>/null), on a
  // detached node, or still inside the panel (its dialog included, where
  // an in-flight delete parks focus on the dialog container). Live focus
  // anywhere else (composer, sidebar, the toggle itself) is the user's
  // and is never stolen. Callers settle before queueing any close, while
  // the panel is still in the DOM. Targets per leg: the chat heading for
  // panel/session closes, the panel heading after a non-last delete.
  const focusIfDisplaced = useCallback((target: RefObject<HTMLElement | null>) => {
    const active = document.activeElement
    const displaced =
      active === null ||
      active === document.body ||
      (active instanceof HTMLElement && !active.isConnected) ||
      panelRef.current?.contains(active) === true
    if (displaced) target.current?.focus()
  }, [])

  // Switching chats closes the panel; the next chat's count decides the
  // toggle. `useChatFiles` clears the old chat's pending delete in the same
  // effect flush, so settling displaced focus before queueing the close
  // still sees the closing panel (and any dialog inside it) in the DOM.
  const previousSession = useRef(sessionID)
  useEffect(() => {
    if (previousSession.current !== sessionID) {
      previousSession.current = sessionID
      if (fallbackRef) focusIfDisplaced(fallbackRef)
      setOpen(false)
      setView("files")
      setDiscardPrompt(false)
      pendingOpenRef.current = null
    }
  }, [sessionID, fallbackRef, focusIfDisplaced])

  // The last file was deleted (or a refresh came back empty) while open: the
  // toggle unmounts with the count, so settle focus on the chat heading —
  // displaced-only, never over focus the user moved elsewhere (the
  // composer) while the delete/reload was in flight. A document target keeps
  // the panel alive without files.
  useEffect(() => {
    if (!open || files.status !== "ready" || !loaded || count > 0) return
    if (editor.target !== null) return
    if (fallbackRef) focusIfDisplaced(fallbackRef)
    setOpen(false)
  }, [open, files.status, loaded, count, editor.target, fallbackRef, focusIfDisplaced])

  // Focus the heading on open and whenever the seat crosses while open —
  // the previous seat's focused element unmounts on the crossing. While
  // the delete confirmation is up it owns focus (its autoFocus remounts
  // with the seat), so the crossing must not steal it to the heading.
  // `pendingDelete` is deliberately not a dependency: when the dialog
  // closes, its own cancel/confirm path has already settled focus.
  useEffect(() => {
    if (open && !files.pendingDelete) headingRef.current?.focus()
  }, [open, presentation])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // The delete confirmation owns Escape (and is disabled-out while a
      // delete write is in flight); the panel must not close underneath it.
      if (files.pendingDelete || files.deleting) return
      // A non-modal rail only answers Escape from inside itself.
      if (presentation === "rail" && !panelRef.current?.contains(document.activeElement)) return
      event.preventDefault()
      // Escape on the inline discard confirmation answers it, not the panel.
      if (discardPrompt) {
        keepEditing()
        return
      }
      closePanel(true)
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open, presentation, files.pendingDelete, files.deleting, closePanel, discardPrompt, keepEditing])

  // Modal seats own Tab (ArchiveSessionDialog/AddMenu sheet): cycle inside.
  // While the delete confirmation is up it traps Tab itself, so defer to it.
  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab" || presentation === "rail" || files.pendingDelete) return
    const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      event.preventDefault()
      headingRef.current?.focus()
      return
    }
    const active = document.activeElement
    const index = focusable.indexOf(active as HTMLElement)
    // Heading-position-aware natural order: in the full-screen seat the
    // back button precedes the heading in the DOM, so heading Tab should
    // continue to the first body control and heading Shift+Tab back to
    // the back button; wrapping there would skip the back button going
    // forward. Only when no control exists on that side does the wrap
    // below engage. Where the heading precedes the first focusable
    // (sheet seat), the wrap behavior stays as-is.
    const heading = headingRef.current
    if (heading && active === heading && first) {
      const precedesFirst =
        (heading.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      if (!precedesFirst) {
        const hasFollowing = focusable.some(
          (el) => (heading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        )
        const hasPreceding = focusable.some(
          (el) => (el.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        )
        if (event.shiftKey ? hasPreceding : hasFollowing) return
      }
    }
    // `index <= 0` (the AddMenu sheet pattern) also catches the heading:
    // it is focused on open and inside the panel, but not in the focusable
    // set, so an active===first check alone would let Shift+Tab escape.
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault()
        last.focus()
      }
    } else if (index === -1 || index === focusable.length - 1) {
      event.preventDefault()
      first.focus()
    }
  }

  // A confirmed delete that leaves files behind: settle on the panel
  // heading displaced-only — the normal path parks focus on the dialog
  // container in flight (inside the panel, so displaced), while focus the
  // user moved out of the dialog in the meantime is theirs to keep. The
  // last-file case is the effect above.
  const onDeleted = useCallback(
    (remaining: number) => {
      if (remaining > 0) focusIfDisplaced(headingRef)
    },
    [focusIfDisplaced],
  )

  return {
    sessionID,
    files,
    open,
    view,
    presentation,
    count,
    showToggle,
    panelID,
    titleID,
    toggleRef,
    panelRef,
    headingRef,
    onToggle,
    closePanel,
    onPanelKeyDown,
    onDeleted,
    document: editor,
    openDocument,
    showFiles,
    discardPrompt,
    discardAndClose,
    keepEditing,
  }
}

export type SessionSidePanelControls = ReturnType<typeof useSessionSidePanel>
