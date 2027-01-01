import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import type { ChatFileInfo } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { PaperclipIcon, PlusIcon } from "../components/icons"
import { useMediaQuery } from "../lib/useMediaQuery"

const ACCEPT =
  ".txt,.md,.csv,.json,.log,.png,.jpg,.jpeg,.gif,.webp,.pdf,.docx,.xlsx,.pptx,.zip,image/*,application/pdf"

/** Desktop breakpoint for panel vs sheet, matching spec 04/15 and Tailwind `sm`. */
const WIDE_QUERY = "(min-width: 640px)"

const MENU_ITEM = '[role="menuitem"]:not([disabled])'

/**
 * The composer's add menu (spec 04 "Add menu", spec 15 MV-02): the plus button
 * opens a panel above the composer on wide viewports and a bottom sheet below
 * 640 px. Both presentations render the same row set.
 *
 * Rows: "Add files" and available indexed files from this chat. Web search, image generation and
 * deep research have no truthful composer row on any host yet (see
 * docs/implementation/43-composer-add-menu.md): `PromptRequest` carries no
 * per-prompt tool toggle, and image generation/deep research have no
 * contract, port method or BFF surface. A row appears only when a capability
 * is shipped, supported by the active agent/model and configured on the
 * current host, and activating it does something real.
 *
 * Keyboard/focus follows the `ChatMenu` menu precedent: focus moves to the
 * first row on open, arrow keys wrap between rows, `Escape` closes and returns
 * focus to the plus button, and an outside pointer/focus closes without
 * stealing focus (displaced-only). The sheet additionally traps `Tab` like
 * the app's modal dialogs (`ArchiveSessionDialog`) and its backdrop restores
 * focus to the trigger, matching spec 15's "backdrop close with focus
 * restored". The shared row takes its semantics from the presentation: a
 * `menuitem` only inside the desktop `role="menu"`; inside the sheet's modal
 * `role="dialog"` (no menu ancestor) it is a plain button.
 */
export function ComposerAddMenu({
  onPick,
  storedFiles,
  onPickStored,
  coarse = false,
}: {
  onPick(files: readonly File[]): void
  storedFiles?: readonly ChatFileInfo[]
  onPickStored?: (file: ChatFileInfo) => void
  /** Coarse pointer (Composer's media query): rows get 44 px touch targets. */
  coarse?: boolean
}) {
  const t = useT()
  const wide = useMediaQuery(WIDE_QUERY)
  const sheet = !wide
  const [open, setOpen] = useState(false)
  const [measured, setMeasured] = useState<{ width: number; right: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelID = useId()
  const titleID = useId()

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      close(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      close(true)
    }
    // Focus leaving the panel closes it, like pointer-down outside (ChatMenu).
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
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
  }, [open, close])

  // Focus follows the panel state: the first row on open (ChatMenu precedent).
  // `sheet` is a dependency too: crossing the breakpoint while open remounts
  // the row in the other presentation, so focus must move to the new row
  // instead of dropping to <body> with the unmounted one. The sheet row is a
  // plain button (no menuitem role inside the dialog), so it is located by
  // its test id when no menuitem matches.
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    const target =
      panel?.querySelector<HTMLElement>(MENU_ITEM) ??
      panel?.querySelector<HTMLElement>('[data-testid="composer-add-files"]')
    if (target) target.focus()
    else triggerRef.current?.focus()
  }, [open, sheet])

  // Desktop geometry (spec 15): the panel spans the composer column and its
  // right edge aligns with the composer's right edge, measured from the
  // dropzone that owns the trigger. The CSS fallback (right-aligned to the
  // trigger, viewport-capped width) covers jsdom/SSR where rects are zero.
  useEffect(() => {
    if (!open || sheet) return
    const measure = () => {
      const trigger = triggerRef.current
      const zone = trigger?.closest<HTMLElement>('[data-testid="composer-dropzone"]')
      const triggerRect = trigger?.getBoundingClientRect()
      const zoneRect = zone?.getBoundingClientRect()
      if (!triggerRect || !zoneRect || zoneRect.width <= 0) {
        setMeasured(null)
        return
      }
      setMeasured({
        width: Math.min(768, zoneRect.width),
        right: -(zoneRect.right - triggerRect.right),
      })
    }
    measure()
    window.addEventListener("resize", measure)
    return () => window.removeEventListener("resize", measure)
  }, [open, sheet])

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    const active = document.activeElement
    if (event.key === "Tab" && sheet) {
      // Modal sheet: Tab wraps inside, like ArchiveSessionDialog.
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>("button:not([disabled])"),
      )
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (first === undefined || last === undefined) return
      const index = focusable.indexOf(active as HTMLElement)
      if (event.shiftKey && (index <= 0)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (index === -1 || index === focusable.length - 1)) {
        event.preventDefault()
        first.focus()
      }
      return
    }
    const items = Array.from(panel.querySelectorAll<HTMLElement>(MENU_ITEM))
    if (items.length === 0 || !(active instanceof HTMLElement)) return
    const index = items.indexOf(active)
    if (index === -1) return
    if (event.key === "Tab") {
      // Desktop menu: tabbing out closes without stealing focus (ChatMenu).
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

  // Close-by-action: focus returns to the plus button before the native
  // picker opens, so focus never drops to <body> after cancel or complete.
  const activateAddFiles = () => {
    close(true)
    inputRef.current?.click()
  }

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPick(Array.from(event.target.files ?? []))
    event.target.value = ""
    triggerRef.current?.focus()
  }

  // Picker cancel: React has no typed `onCancel` for file inputs, so listen
  // natively. Activation already parked focus on the trigger; this re-parks it
  // if the browser moved focus into the input while the picker was open.
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    const onCancel = () => triggerRef.current?.focus()
    input.addEventListener("cancel", onCancel)
    return () => input.removeEventListener("cancel", onCancel)
  }, [])

  // Spec 08: add-menu rows use the `radius-md` band (rounded-card, 16px).
  const rowClass = `flex w-full items-center gap-2 rounded-card px-2 py-1.5 text-start hover:bg-selected focus-visible:bg-hover ${
    coarse ? "min-h-11" : "min-h-9"
  }`

  // One visual row, semantics per presentation: `menuitem` only under the
  // desktop `role="menu"`; the sheet renders it as a plain button inside its
  // modal dialog (an orphan menuitem there has no menu ancestor).
  const addFilesRow = (menuItem: boolean) => (
    <button
      type="button"
      role={menuItem ? "menuitem" : undefined}
      data-testid="composer-add-files"
      onClick={activateAddFiles}
      className={`${rowClass} bg-hover`}
    >
      <PaperclipIcon className="size-4 shrink-0" />
      <span className="shrink-0 text-sm">{t("composer.addFiles")}</span>
      <span className="truncate text-xs text-muted">{t("composer.addFilesHint")}</span>
    </button>
  )

  const storedRows = (menuItem: boolean) => onPickStored && storedFiles?.map((file) => (
    <button
      key={file.name}
      type="button"
      role={menuItem ? "menuitem" : undefined}
      data-testid="composer-use-stored-file"
      onClick={() => { onPickStored(file); close(true) }}
      className={rowClass}
      title={file.name}
    >
      <PaperclipIcon className="size-4 shrink-0" />
      <span className="truncate text-sm">{t("composer.reuseFile", { name: file.name })}</span>
    </button>
  ))

  return (
    <div className="relative" onKeyDown={onMenuKeyDown}>
      <button
        type="button"
        ref={triggerRef}
        data-testid="attach-button"
        aria-haspopup={sheet ? "dialog" : "menu"}
        aria-expanded={open}
        aria-controls={open ? panelID : undefined}
        aria-label={t("composer.attach")}
        title={t("composer.attach")}
        onClick={() => (open ? close(false) : setOpen(true))}
        className={`btn btn-ghost btn-sm btn-circle shrink-0 ${coarse ? "min-h-11 min-w-11" : ""}`}
      >
        <PlusIcon className="size-5" />
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        data-testid="attachment-input"
        aria-label={t("composer.attach")}
        className="hidden"
        onChange={handleChange}
      />

      {open && sheet ? (
        <div ref={panelRef} data-testid="composer-add-sheet-root" className="fixed inset-0 z-50">
          <div
            data-testid="composer-add-sheet-backdrop"
            // Click, not pointerdown: the mousedown default focus move that
            // follows a pointerdown would undo the restore-to-trigger.
            onClick={() => close(true)}
            className="absolute inset-0 bg-scrim"
          />
          <div
            id={panelID}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleID}
            data-testid="composer-add-sheet"
            className="absolute inset-x-0 bottom-0 max-h-[378px] overflow-y-auto rounded-t-composer border border-subtle bg-elevated pt-2 ps-[max(0.5rem,env(safe-area-inset-left))] pe-[max(0.5rem,env(safe-area-inset-right))] pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-lg"
          >
            <div aria-hidden="true" className="mx-auto mb-1 h-1 w-10 rounded-full bg-strong" />
            <div className="flex items-center gap-2 px-2 pb-1">
              <h2 id={titleID} className="text-sm font-medium">
                {t("composer.addMenuTitle")}
              </h2>
              <button
                type="button"
                data-testid="composer-add-close"
                aria-label={t("composer.addMenuClose")}
                title={t("composer.addMenuClose")}
                onClick={() => close(true)}
                className={`btn btn-ghost btn-sm btn-circle ms-auto shrink-0 ${coarse ? "min-h-11 min-w-11" : ""}`}
              >
                ×
              </button>
            </div>
            {addFilesRow(false)}
            {storedRows(false)}
          </div>
        </div>
      ) : open ? (
        <div
          id={panelID}
          ref={panelRef}
          role="menu"
          aria-label={t("composer.attachmentsLabel")}
          data-testid="composer-add-menu"
          style={measured ? { width: measured.width, right: measured.right } : undefined}
          className="absolute end-0 bottom-full z-50 mb-2 max-h-[378px] w-[min(48rem,calc(100vw-2rem))] overflow-y-auto rounded-composer border border-subtle bg-elevated p-2 shadow-lg"
        >
          {addFilesRow(true)}
          {storedRows(true)}
        </div>
      ) : null}
    </div>
  )
}
