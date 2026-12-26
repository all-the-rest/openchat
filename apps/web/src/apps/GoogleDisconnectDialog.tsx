import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

// Narrowest dialog copy column: 320 px viewport − 32 pt overlay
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
 * `apps/web-rune/src/google_disconnect_dialog_copy.rs` (58..=320). Return null
 * instead of clipping when the uncapped height exceeds the canvas limit; the
 * host then shows the DOM copy and the card scrolls.
 */
export function googleDisconnectDialogCopySeat(titleText: string, bodyText: string): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const required = TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

/**
 * The Google disconnect confirmation of `/apps` (#87, spec 09). Mirrors the
 * remove-server dialog: a modal `alertdialog`, focus on the safe Cancel
 * action on open, Tab wraps inside, Escape cancels except while the
 * disconnect runs. Disconnecting revokes the grant at Google and deletes
 * the stored tokens host-side, so it confirms like a destructive action.
 * The h2 + p copy is painted by the `openchat-google-disconnect-dialog-copy`
 * Rune island when it fits the capped canvas; oversized copy stays visible in
 * host DOM inside a scrollable card. The dialog role, labels, focus cycle,
 * error banner and buttons stay 100% host DOM.
 */
export function GoogleDisconnectDialog({
  removing,
  problem,
  onCancel,
  onConfirm,
}: {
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

  // While the disconnect runs the confirm button disables; park focus on
  // the dialog itself so the trap stays reachable.
  useEffect(() => {
    if (removing) dialogRef.current?.focus()
  }, [removing])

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

  const titleText = t("apps.google.disconnectTitle")
  const bodyText = t("apps.google.disconnectBody")
  const seat = googleDisconnectDialogCopySeat(titleText, bodyText)
  const copyClassName = seat === null ? "flex flex-col gap-3" : "relative flex flex-col gap-3"

  return (
    <div
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="apps-google-disconnect-title"
      aria-describedby="apps-google-disconnect-body"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="apps-google-disconnect-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-app/70 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-card border border-subtle bg-elevated p-4">
        <div
          className={copyClassName}
          style={seat === null ? undefined : { height: `${seat}px` }}
        >
          <h2 id="apps-google-disconnect-title" className="break-words text-base font-semibold">
            {titleText}
          </h2>
          <p id="apps-google-disconnect-body" className="break-words text-sm text-secondary">
            {bodyText}
          </p>
          {seat === null ? null : (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <RuneSurface
                island="openchat-google-disconnect-dialog-copy"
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
            {t("apps.google.cancel")}
          </button>
          <button
            type="button"
            data-testid="apps-google-disconnect-confirm"
            onClick={onConfirm}
            disabled={removing}
            className="btn btn-error btn-sm pointer-coarse:min-h-11"
          >
            {removing
              ? t("apps.google.disconnecting")
              : t("apps.google.disconnectConfirm")}
          </button>
        </div>
      </div>
    </div>
  )
}
