import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

// Narrowest dialog copy column: 320 px viewport − 32 pt fixed inset
// `ps/pe-[max(1rem,env(safe-area-inset-*))]` − 32 pt card `p-4` − 2 pt card
// `border-subtle` = 254 pt. The title uses 16 conservative Unicode code points
// per line (254 / 16 = 15.9 pt per column, wider than a full-em glyph at the
// 16 px title size / 12 pt); the body uses 18 columns (14.1 pt per column,
// wider than the 14 px body em / 10.5 pt). This leaves margin for wide CJK and
// emoji glyphs; ZWJ sequences are conservatively counted by their members.
const TITLE_COLUMNS = 16
const BODY_COLUMNS = 18
const TITLE_LINE = 26 // --text-base--line-height: 1.625rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 12 // flex-col gap-3
const MIN_SEAT = 58 // one title line + gap-3 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the h2 + p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/remove_server_dialog_copy.rs` (58..=320). `titleText`
 * already contains the full server label interpolated by `t()`, so an
 * arbitrary-length name increases the wrapped title line count. Return null
 * instead of clipping when the uncapped height exceeds the canvas limit; the
 * host then shows the DOM copy and the card scrolls.
 */
export function removeServerDialogCopySeat(titleText: string, bodyText: string): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const required = TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

/**
 * The removal confirmation of `/apps` (#70, spec 09). It is a modal
 * `alertdialog`: focus moves to the safe Cancel action on open, `Tab` wraps
 * inside the dialog, and `Escape` takes the same cancel path as the button
 * except while the delete runs. The page restores focus to the row button
 * that opened it. The h2 + p copy is painted by the
 * `openchat-remove-server-dialog-copy` Rune island when it fits the capped
 * canvas; oversized copy stays visible in host DOM inside a scrollable card.
 * The dialog role, labels, focus cycle, error banner and buttons stay 100%
 * host DOM.
 */
export function RemoveServerDialog({
  serverLabel,
  removing,
  problem,
  onCancel,
  onConfirm,
}: {
  /** Display title of the server being removed. */
  serverLabel: string
  removing: boolean
  problem: AppNotice | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || removing) return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onCancel, removing])

  // While the delete runs the confirm button disables and focus would drop
  // to <body> with the trap unreachable; park it on the dialog itself.
  useEffect(() => {
    if (removing) dialogRef.current?.focus()
  }, [removing])

  // A modal dialog owns Tab: from the first/last button — or from anywhere
  // outside the enabled set (the container) — Tab wraps to the first
  // button and Shift+Tab to the last.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button") ?? [],
    ).filter((element) => !(element as HTMLButtonElement).disabled)
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      event.preventDefault()
      dialogRef.current?.focus()
      return
    }
    const index = focusable.indexOf(document.activeElement as HTMLElement)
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

  const titleText = t("apps.remove.title", { server: serverLabel })
  const bodyText = t("apps.remove.body")
  const seat = removeServerDialogCopySeat(titleText, bodyText)
  const copyClassName = seat === null ? "flex flex-col gap-3" : "relative flex flex-col gap-3"

  return (
    <div
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="apps-remove-title"
      aria-describedby="apps-remove-body"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="apps-remove-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-app/70 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-card border border-subtle bg-elevated p-4">
        <div
          className={copyClassName}
          style={seat === null ? undefined : { height: `${seat}px` }}
        >
          <h2 id="apps-remove-title" className="break-words text-base font-semibold">
            {titleText}
          </h2>
          <p id="apps-remove-body" className="break-words text-sm text-secondary">
            {bodyText}
          </p>
          {seat === null ? null : (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <RuneSurface
                island="openchat-remove-server-dialog-copy"
                props={{ titleText, bodyText, seat }}
                className="h-full w-full"
              />
            </div>
          )}
        </div>
        {problem === null ? null : (
          <ErrorBanner message={t(problem.key, problem.vars)} />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            ref={cancelRef}
            onClick={onCancel}
            disabled={removing}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("apps.remove.cancel")}
          </button>
          <button
            type="button"
            data-testid="apps-remove-confirm"
            onClick={onConfirm}
            disabled={removing}
            className="btn btn-error btn-sm pointer-coarse:min-h-11"
          >
            {removing
              ? t("apps.remove.removing")
              : t("apps.removeServer", { server: serverLabel })}
          </button>
        </div>
      </div>
    </div>
  )
}
