import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { SessionInfo } from "@openchat/contracts"
import { ArchiveIcon, MoreIcon, PinIcon, TrashIcon } from "../components/icons"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { DeleteConfirmPanel, ITEM, RenamePanel } from "./ChatMenuPanels"
import { runMenuConfirm } from "./useMenuActions"

/** The archive confirmation loads with its first use, like the header menu. */
const ArchiveSessionDialog = lazy(() =>
  import("./ArchiveSessionDialog").then((module) => ({ default: module.ArchiveSessionDialog })),
)

type Mode = "menu" | "rename" | "archive" | "delete"

const MENU_ITEM = '[role="menuitem"]:not([disabled])'

/** Bound per row by `SessionRows`; the session id stays out of the menu. */
export interface SessionRowMenuActions {
  rename?: (title: string) => Promise<boolean>
  setPinned?: (pinned: boolean) => Promise<boolean>
  archive?: () => Promise<boolean>
  delete?: () => Promise<boolean>
}

/**
 * Per-row history menu (#208): the same rename/pin/archive/delete mutations
 * and confirmation panels as the chat header menu, but attached to the row so
 * a chat no longer has to be opened first. It never navigates: the sidebar
 * list updates in place through the sessions store, and outcomes are
 * announced through the sidebar's live region.
 */
export function SessionRowMenu({
  session,
  actions,
  onAnnounce,
}: {
  session: SessionInfo
  actions: SessionRowMenuActions
  onAnnounce?: (message: string) => void
}) {
  const t = useT()
  const title = session.title || t("session.untitled")
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<Mode>("menu")
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<MessageKey | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const renameRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const panelID = useId()
  const renameID = useId()

  const announce = useCallback(
    (key: MessageKey) => onAnnounce?.(t(key)),
    [onAnnounce, t],
  )

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    setMode("menu")
    setFailure(null)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  /**
   * Focus after the store update, not before it: pinning remounts the row into
   * the other section and archive/delete remove it, so the trigger focused
   * synchronously would be detached in the same commit. The row is looked up
   * again by session id; when it is gone, focus moves to a captured neighbour.
   */
  const restoreFocusAfterUpdate = useCallback(
    (neighbour: HTMLElement | null) => {
      requestAnimationFrame(() => {
        const row = document.querySelector<HTMLElement>(
          `[data-testid="session-row-menu"][data-session-id="${session.id}"]`,
        )
        ;(row ?? neighbour)?.focus()
      })
    },
    [session.id],
  )

  /** The next (or previous) row trigger, captured before the row disappears. */
  const neighbourTrigger = (): HTMLElement | null => {
    const all = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="session-row-menu"]'))
    const own = all.findIndex((element) => element.dataset.sessionId === session.id)
    if (own === -1) return null
    return all[own + 1] ?? all[own - 1] ?? null
  }

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      // The archive dialog lives outside the panel; outside clicks reset mode.
      if (document.querySelector('[data-testid="chat-archive-dialog"]')?.contains(target)) return
      close(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || mode === "archive" || busy) return
      event.preventDefault()
      if (mode !== "menu") {
        setMode("menu")
        setFailure(null)
        return
      }
      close(true)
    }
    // Focus leaving the menu closes it, like pointer-down out.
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

  // Focus follows the panel state, mirroring the header menu.
  useEffect(() => {
    if (!open) return
    if (mode === "rename") renameRef.current?.focus()
    else if (mode === "delete") cancelRef.current?.focus()
    else if (mode === "menu") {
      const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM) ?? [])
      items[0]?.focus()
    }
  }, [open, mode])

  // Arrow keys wrap between enabled items; Tab keeps native order and closes
  // the panel when it leaves the last (or first, with Shift) item.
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

  const startRename = () => {
    setDraft(title)
    setFailure(null)
    setMode("rename")
  }

  const submitRename = async (event: { preventDefault(): void }) => {
    event.preventDefault()
    const next = draft.trim()
    if (busy || next.length === 0 || !actions.rename) return
    if (next === title) {
      close(true)
      return
    }
    setBusy(true)
    setFailure(null)
    try {
      if (await actions.rename(next)) {
        close(true)
        announce("chat.renameDone")
      } else {
        setFailure("chat.renameFailed")
        announce("chat.renameFailed")
      }
    } catch {
      setFailure("chat.renameFailed")
      announce("chat.renameFailed")
    } finally {
      setBusy(false)
    }
  }

  // Pin/unpin is a single-flag write with no confirmation: a stored value
  // closes the menu, a refusal keeps it open with its reason.
  const togglePin = async () => {
    if (busy || !actions.setPinned) return
    const next = !session.pinned
    setBusy(true)
    setFailure(null)
    try {
      if (await actions.setPinned(next)) {
        const neighbour = neighbourTrigger()
        close(false)
        restoreFocusAfterUpdate(neighbour)
        announce(next ? "chat.pinDone" : "chat.unpinDone")
      } else {
        setFailure(next ? "chat.pinFailed" : "chat.unpinFailed")
        announce(next ? "chat.pinFailed" : "chat.unpinFailed")
      }
    } catch {
      setFailure(next ? "chat.pinFailed" : "chat.unpinFailed")
      announce(next ? "chat.pinFailed" : "chat.unpinFailed")
    } finally {
      setBusy(false)
    }
  }

  const confirmArchive = () =>
    runMenuConfirm({
      run: actions.archive,
      busy,
      setBusy,
      setFailed: (value) => setFailure(value ? "chat.archiveFailed" : null),
      onSuccess: () => {
        const neighbour = neighbourTrigger()
        close(false)
        restoreFocusAfterUpdate(neighbour)
        announce("session.archiveDone")
      },
    })

  const confirmDelete = () =>
    runMenuConfirm({
      run: actions.delete,
      busy,
      setBusy,
      setFailed: (value) => setFailure(value ? "chat.deleteFailed" : null),
      onSuccess: () => {
        const neighbour = neighbourTrigger()
        close(false)
        restoreFocusAfterUpdate(neighbour)
        announce("session.deleteDone")
      },
    })

  if (!actions.rename && !actions.setPinned && !actions.archive && !actions.delete) {
    return null
  }

  return (
    <div
      className="relative shrink-0"
      data-testid="session-row-menu-wrap"
      data-session-id={session.id}
    >
      <button
        type="button"
        ref={triggerRef}
        data-testid="session-row-menu"
        data-session-id={session.id}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={panelID}
        aria-label={t("session.rowMenu", { title })}
        title={t("session.rowMenu", { title })}
        onClick={() => (open ? close(false) : setOpen(true))}
        className={`btn btn-ghost btn-xs my-0.5 shrink-0 px-1 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:opacity-100 ${
          open ? "bg-hover text-base-content opacity-100" : ""
        }`}
      >
        <MoreIcon className="size-3.5" />
      </button>

      {open && mode !== "archive" ? (
        <div
          id={panelID}
          ref={panelRef}
          role={mode === "menu" ? "menu" : "none"}
          aria-label={t("chat.menuLabel")}
          data-testid="session-row-menu-panel"
          data-session-id={session.id}
          onKeyDown={onMenuKeyDown}
          className="absolute end-0 top-full z-50 mt-1 w-60 rounded-row border border-subtle bg-elevated p-2.5 shadow-lg"
        >
          {mode === "rename" ? (
            <RenamePanel
              draft={draft}
              setDraft={setDraft}
              busy={busy}
              failed={failure !== null}
              inputID={renameID}
              inputRef={renameRef}
              onSubmit={submitRename}
              onCancel={() => {
                setMode("menu")
                setFailure(null)
              }}
            />
          ) : mode === "delete" ? (
            <DeleteConfirmPanel
              title={title}
              busy={busy}
              failed={failure !== null}
              cancelRef={cancelRef}
              onConfirm={() => void confirmDelete()}
              onCancel={() => {
                setMode("menu")
                setFailure(null)
              }}
            />
          ) : (
            <>
              {actions.rename ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="session-row-rename"
                  onClick={startRename}
                  className={ITEM}
                >
                  {t("chat.rename")}
                </button>
              ) : null}
              {actions.setPinned ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="session-row-pin"
                  disabled={busy}
                  onClick={() => void togglePin()}
                  className={ITEM}
                >
                  <PinIcon className="size-4 shrink-0" />
                  {session.pinned ? t("chat.unpin") : t("chat.pin")}
                </button>
              ) : null}
              {failure ? (
                <p role="alert" className="px-2 py-1 text-xs text-error">
                  {t(failure)}
                </p>
              ) : null}
              {actions.archive || actions.delete ? (
                <div aria-hidden="true" className="mx-1 my-1.5 border-t border-subtle" />
              ) : null}
              {actions.archive ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="session-row-archive"
                  disabled={busy}
                  onClick={() => {
                    setFailure(null)
                    setMode("archive")
                  }}
                  className={ITEM}
                >
                  <ArchiveIcon className="size-4 shrink-0" />
                  {t("chat.archive")}
                </button>
              ) : null}
              {actions.delete ? (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="session-row-delete"
                  onClick={() => {
                    setFailure(null)
                    setMode("delete")
                  }}
                  className={ITEM}
                >
                  <TrashIcon className="size-4 shrink-0" />
                  {t("chat.delete")}
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {open && mode === "archive" && actions.archive ? (
        <Suspense fallback={null}>
          <ArchiveSessionDialog
            title={title}
            busy={busy}
            failed={failure !== null}
            onCancel={() => {
              setMode("menu")
              setFailure(null)
            }}
            onConfirm={() => void confirmArchive()}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
