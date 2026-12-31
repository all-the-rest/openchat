import {
  Suspense, lazy, useCallback, useEffect, useId, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { Message } from "@openchat/contracts"
import { MoreIcon } from "../components/icons"
import { DeleteConfirmPanel, MenuItems, PauseConfirmPanel, RenamePanel } from "./ChatMenuPanels"
import { runMenuConfirm, usePauseSupportWatch, useTranscriptDownload } from "./useMenuActions"

/** The archive confirmation loads with its first use, like the menu itself. */
const ArchiveSessionDialog = lazy(() =>
  import("./ArchiveSessionDialog").then((module) => ({ default: module.ArchiveSessionDialog })),
)
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"

/** What the open panel shows: the action list, the rename form or a confirm. */
type Mode = "menu" | "rename" | "delete" | "archive" | "pause"

const MENU_ITEM = '[role="menuitem"]:not([disabled])'

/**
 * The transcript header's session menu (spec 02: rename, pin, archive, delete,
 * export in v1). Rename and delete are the shipped session mutations: rename
 * edits the title inline with a cancel, delete asks once before it acts. Export
 * reads the loaded transcript, so it needs no server round-trip.
 *
 * It is a menu, not a modal: `Escape` closes and returns focus to the trigger.
 */
export function ChatMenu({
  title,
  created,
  messages,
  onCompact,
  compactDisabled = false,
  onRename,
  onDelete,
  pinned = false,
  pinSupported = true,
  archived = false,
  onSetPinned,
  onArchive,
  onUnarchive,
  paused = false,
  pauseSupported = true,
  pauseRetryAfter,
  onSetPaused,
}: {
  title: string
  created?: number
  messages: readonly Message[]
  /** Manual compaction; the host rejects it while a run is streaming. */
  onCompact?: () => void
  compactDisabled?: boolean
  /** Resolves true when the new title was stored; the caller owns the list. */
  onRename?: (title: string) => Promise<boolean>
  /** Resolves true when the chat is gone; the caller navigates away. */
  onDelete?: () => Promise<boolean>
  /** Current pin state; the item label switches with it. */
  pinned?: boolean
  /**
   * Capability honesty: the live OpenCode host has no pin flag, so the caller
   * omits the item there instead of showing a state that can never succeed.
   */
  pinSupported?: boolean
  /** Current archive state; an archived chat offers unarchive instead. */
  archived?: boolean
  /** Resolves true when the pin flag was stored. */
  onSetPinned?: (pinned: boolean) => Promise<boolean>
  /** Resolves true when the chat is archived; the caller navigates away. */
  onArchive?: () => Promise<boolean>
  /** Resolves true when the chat is unarchived. */
  onUnarchive?: () => Promise<boolean>
  /** Current pause state; a paused chat offers resume instead of pause. */
  paused?: boolean
  /**
   * Capability honesty: the live OpenCode host has no session pause, so the
   * caller omits the item there (and withdraws it after a learned `501`).
   */
  pauseSupported?: boolean
  /** `Retry-After` seconds of the last throttled pause/resume attempt. */
  pauseRetryAfter?: number
  /** Resolves true when the pause/resume was stored. */
  onSetPaused?: (paused: boolean) => Promise<boolean>
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>("menu")
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [flagFailure, setFlagFailure] = useState<MessageKey | null>(null)
  const { returnFocusIndex, captureInvoker } = usePauseSupportWatch({
    open,
    pauseSupported,
    onWithdrawn: () => {
      setMode("menu")
      setFailed(false)
      setFlagFailure("chat.pauseUnsupported")
    },
  })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const renameRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const panelID = useId()
  const renameID = useId()

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    setMode("menu")
    setFailed(false)
    setFlagFailure(null)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      // Archive dialog lives outside the panel; outside clicks reset mode.
      if (document.querySelector('[data-testid="chat-archive-dialog"]')?.contains(target)) return
      close(false)
    }
    // Escape backs out one layer (#213): a confirmation or the rename form
    // returns to the action list, a second Escape closes the menu. The archive
    // dialog is modal and owns Escape; its cancel brings us back here.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || mode === "archive" || busy) return
      event.preventDefault()
      if (mode !== "menu") {
        setMode("menu")
        setFailed(false)
        setFlagFailure(null)
        return
      }
      close(true)
    }
    // Focus leaving the panel closes the menu, like pointer-down out.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      if (document.querySelector('[data-testid="chat-archive-dialog"]')?.contains(target)) return
      close(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("focusin", onFocusIn)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("focusin", onFocusIn)
    }
  }, [open, close, mode, busy])

  // Focus follows the panel state: the first action in the list, the title
  // field while renaming, and the safe Cancel while a delete is confirmed.
  useEffect(() => {
    if (!open) return
    if (mode === "rename") renameRef.current?.focus()
    else if (mode === "delete" || mode === "pause") cancelRef.current?.focus()
    else {
      const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])
      const index = returnFocusIndex.current
      returnFocusIndex.current = null
      const target = index !== null ? items[index] : items[0]
      if (target) target.focus()
      else triggerRef.current?.focus()
    }
  }, [open, mode])

  // Arrow keys move between enabled items with wrap-around (app bar menu
  // precedent); `Tab` keeps native order, but tabbing out closes the panel.
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open || mode !== "menu") return
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])
    const active = document.activeElement
    if (items.length === 0 || !(active instanceof HTMLElement)) return
    const index = items.indexOf(active)
    if (index === -1) return
    if (event.key === "Tab") {
      if (event.shiftKey ? index === 0 : index === items.length - 1) close(false)
      return
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
    event.preventDefault()
    const next =
      event.key === "ArrowDown"
        ? (index + 1) % items.length
        : event.key === "ArrowUp"
          ? (index - 1 + items.length) % items.length
          : event.key === "Home"
            ? 0
            : items.length - 1
    items[next]?.focus()
  }

  const downloadTranscript = useTranscriptDownload()
  const download = () => {
    close(false)
    // A refused object URL or a blocked download must not fail silently.
    setNotice(t(downloadTranscript({ title, created, messages }) ? "chat.downloadDone" : "chat.downloadFailed"))
  }

  const startRename = () => {
    setDraft(title)
    setFailed(false)
    setMode("rename")
  }

  const submitRename = async (event: { preventDefault(): void }) => {
    event.preventDefault()
    const next = draft.trim()
    if (busy || next.length === 0 || !onRename) return
    setBusy(true)
    setFailed(false)
    try {
      if (await onRename(next)) {
        close(false)
        setNotice(t("chat.renameDone"))
      } else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  // Pin/unpin and unarchive are single-flag writes with no confirmation: the
  // caller stores the flag; a failure stays in the menu with its reason shown.
  const applyFlag = async (
    run: (() => Promise<boolean>) | undefined,
    doneKey: MessageKey,
    failedKey: MessageKey,
  ) => {
    if (busy || !run) return
    setBusy(true)
    setFlagFailure(null)
    try {
      if (await run()) {
        // The panel unmounts on success; focus falls back to the trigger
        // instead of <body> (resume follows the F1 close(true) precedent).
        close(true)
        setNotice(t(doneKey))
      } else {
        setFlagFailure(failedKey)
      }
    } catch {
      setFlagFailure(failedKey)
    } finally {
      setBusy(false)
    }
  }

  // No success notice for archive/delete: both navigate away, which
  // unmounts this menu before any announcement here could be heard.
  const confirmArchive = () =>
    runMenuConfirm({ run: onArchive, busy, setBusy, setFailed, onSuccess: () => close(false) })
  const confirmPause = () =>
    runMenuConfirm({
      run: onSetPaused ? () => onSetPaused(true) : undefined,
      busy,
      setBusy,
      setFailed,
      onSuccess: () => {
        close(true)
        setNotice(t("chat.pauseDone"))
      },
    })
  const confirmDelete = () =>
    runMenuConfirm({ run: onDelete, busy, setBusy, setFailed, onSuccess: () => close(false) })

  return (
    <div className="relative" onKeyDown={onMenuKeyDown}>
      <button
        type="button"
        ref={triggerRef}
        data-testid="chat-menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelID}
        aria-label={t("chat.menuTrigger")}
        title={t("chat.menuTrigger")}
        onClick={() => (open ? close(false) : setOpen(true))}
        className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        <MoreIcon className="size-4" />
      </button>

      {open && mode !== "archive" ? (
        <div
          id={panelID}
          ref={panelRef}
          role={mode === "menu" ? "menu" : "none"}
          aria-label={t("chat.menuLabel")}
          data-testid="chat-menu-panel"
          className="absolute end-0 top-full z-50 mt-1 w-60 rounded-row border border-subtle bg-elevated p-2.5 shadow-lg"
        >
          {mode === "rename" ? (
            <RenamePanel
              draft={draft}
              setDraft={setDraft}
              busy={busy}
              failed={failed}
              inputID={renameID}
              inputRef={renameRef}
              onSubmit={submitRename}
              onCancel={() => {
                setMode("menu")
                setFailed(false)
              }}
            />
          ) : mode === "pause" ? (
            <PauseConfirmPanel
              busy={busy}
              failed={failed}
              retryAfter={pauseRetryAfter}
              cancelRef={cancelRef}
              onConfirm={() => void confirmPause()}
              onCancel={() => {
                setMode("menu")
                setFailed(false)
              }}
            />
          ) : mode === "delete" ? (
            <DeleteConfirmPanel
              title={title}
              busy={busy}
              failed={failed}
              cancelRef={cancelRef}
              onConfirm={() => void confirmDelete()}
              onCancel={() => {
                setMode("menu")
                setFailed(false)
              }}
            />
          ) : (
            <MenuItems
              showRename={Boolean(onRename)}
              showPin={Boolean(onSetPinned) && pinSupported}
              pinned={pinned}
              busy={busy}
              flagFailure={flagFailure}
              flagRetryAfter={flagFailure === "chat.resumeFailed" ? pauseRetryAfter : undefined}
              showCompact={Boolean(onCompact)}
              compactDisabled={compactDisabled}
              showUnarchive={archived && Boolean(onUnarchive)}
              showArchive={Boolean(onArchive) && !archived}
              showDelete={Boolean(onDelete)}
              showPause={Boolean(onSetPaused) && pauseSupported}
              paused={paused}
              onRename={startRename}
              onTogglePin={() => {
                const next = !pinned
                void applyFlag(onSetPinned ? () => onSetPinned(next) : undefined, next ? "chat.pinDone" : "chat.unpinDone", next ? "chat.pinFailed" : "chat.unpinFailed")
              }}
              onCompact={() => { close(false); onCompact?.() }}
              onDownload={download}
              onUnarchive={() => void applyFlag(onUnarchive, "session.unarchiveDone", "session.unarchiveFailed")}
              onArchive={() => { setFailed(false); setMode("archive") }}
              onDelete={() => { setFailed(false); setMode("delete") }}
              onPause={(event) => {
                captureInvoker(panelRef.current, MENU_ITEM, event.currentTarget)
                setFailed(false)
                setMode("pause")
              }}
              onResume={() => void applyFlag(onSetPaused ? () => onSetPaused(false) : undefined, "chat.resumeDone", "chat.resumeFailed")}
            />
          )}
        </div>
      ) : null}

      {open && mode === "archive" && onArchive ? (
        <Suspense fallback={null}>
          <ArchiveSessionDialog
            title={title}
            busy={busy}
            failed={failed}
            onCancel={() => {
              setMode("menu")
              setFailed(false)
            }}
            onConfirm={() => void confirmArchive()}
          />
        </Suspense>
      ) : null}

      <span role="status" aria-live="polite" data-testid="chat-menu-status" className="sr-only">
        {notice ?? ""}
      </span>
    </div>
  )
}
