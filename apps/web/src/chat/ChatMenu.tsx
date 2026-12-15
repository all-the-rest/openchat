import {
  Suspense, lazy, useCallback, useEffect, useId, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { Message, ToolStatus } from "@openchat/contracts"
import { MoreIcon } from "../components/icons"
import { DeleteConfirmPanel, MenuItems, RenamePanel } from "./ChatMenuPanels"

/** The archive confirmation loads with its first use, like the menu itself. */
const ArchiveSessionDialog = lazy(() =>
  import("./ArchiveSessionDialog").then((module) => ({ default: module.ArchiveSessionDialog })),
)
import { saveBlob } from "../artifacts/files"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { buildChatMarkdown, chatFilename } from "./export"

const TOOL_STATUS_KEY: Record<ToolStatus, MessageKey> = {
  queued: "tool.status.queued",
  running: "tool.status.running",
  success: "tool.status.success",
  error: "tool.status.error",
}

/** What the open panel shows: the action list, the rename form or a confirm. */
type Mode = "menu" | "rename" | "delete" | "archive"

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
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>("menu")
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [flagFailure, setFlagFailure] = useState<MessageKey | null>(null)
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
      // The archive dialog lives outside the panel; a pointer outside both
      // closes everything and resets the mode, so reopening never revives a
      // stale confirm.
      if (document.querySelector('[data-testid="chat-archive-dialog"]')?.contains(target)) return
      close(false)
    }
    // While an archive write is in flight, `Escape` is a no-op: the dialog
    // buttons are disabled then, and cancelling would abandon the write.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (mode === "archive" && busy)) return
      event.preventDefault()
      close(true)
    }
    // Focus leaving the panel for good (Tab past the last item, a click or
    // programmatic focus elsewhere) closes the menu, like pointer-down out.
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
    else if (mode === "delete") cancelRef.current?.focus()
    else panelRef.current?.querySelector<HTMLElement>(MENU_ITEM)?.focus()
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

  const download = () => {
    close(false)
    try {
      const markdown = buildChatMarkdown({
        title,
        created,
        messages,
        labels: {
          date: t("chat.export.date"),
          user: t("chat.youSaid"),
          assistant: t("chat.assistantSaid"),
          system: t("chat.export.system"),
          tool: t("chat.export.tool"),
          artifact: t("chat.export.artifact"),
          artifactNote: t("chat.export.artifactNote"),
          untitled: t("session.untitled"),
        },
        toolStatus: (status) => t(TOOL_STATUS_KEY[status]),
      })
      saveBlob(
        new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
        chatFilename(title || t("session.untitled")),
      )
      setNotice(t("chat.downloadDone"))
    } catch {
      // A refused object URL or a blocked download must not fail silently.
      setNotice(t("chat.downloadFailed"))
    }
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
        close(false)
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

  const confirmArchive = async () => {
    if (busy || !onArchive) return
    setBusy(true)
    setFailed(false)
    try {
      // No success notice: archiving navigates home, which unmounts this
      // menu before any announcement here could be heard.
      if (await onArchive()) close(false)
      else {
        setFailed(true)
      }
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (busy || !onDelete) return
    setBusy(true)
    setFailed(false)
    try {
      if (await onDelete()) close(false)
      else setFailed(true)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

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
        className="btn btn-ghost btn-sm btn-square"
      >
        <MoreIcon className="size-4" />
      </button>

      {open && mode !== "archive" ? (
        <div
          id={panelID}
          ref={panelRef}
          role="menu"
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
              showCompact={Boolean(onCompact)}
              compactDisabled={compactDisabled}
              showUnarchive={archived && Boolean(onUnarchive)}
              showArchive={Boolean(onArchive) && !archived}
              showDelete={Boolean(onDelete)}
              onRename={startRename}
              onTogglePin={() => {
                const next = !pinned
                void applyFlag(
                  onSetPinned ? () => onSetPinned(next) : undefined,
                  next ? "chat.pinDone" : "chat.unpinDone",
                  next ? "chat.pinFailed" : "chat.unpinFailed",
                )
              }}
              onCompact={() => {
                close(false)
                onCompact?.()
              }}
              onDownload={download}
              onUnarchive={() =>
                void applyFlag(onUnarchive, "session.unarchiveDone", "session.unarchiveFailed")
              }
              onArchive={() => {
                setFailed(false)
                setMode("archive")
              }}
              onDelete={() => {
                setFailed(false)
                setMode("delete")
              }}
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
            onCancel={() => close(true)}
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
