import type { CSSProperties } from "react"
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"

// Narrowest dialog copy column: 320 px viewport − 32 pt fixed inset
// `ps/pe-[max(1rem,env(safe-area-inset-*))]` − 32 pt card `p-4` − 2 pt card
// `border-subtle` = 254 pt. The title is a fixed localized UI string:
// DejaVu Sans Bold at 16 px measures 161.8 pt for en "Archive this chat?"
// (18 chars) and 225.4 pt for de "Diesen Chat archivieren?" (24 chars), both
// ≤ 254 pt; 24 columns = 10.58 pt/char gives ≥13 % headroom over the longest
// title and keeps both locales on one line. DejaVu Sans regular at 14 px
// averages ~8.65 pt/glyph across the alphabet, so 28 columns (242 pt ≤ 254 pt)
// is conservative for the body, including an arbitrary-length user chat title.
const TITLE_COLUMNS = 24
const BODY_COLUMNS = 28
const TITLE_LINE = 24 // --text-base--line-height: 1.5rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 12 // flex-col gap-3
const MIN_SEAT = 56 // one title line + gap-3 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the h2 + p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/archive_dialog_copy.rs` (56..=320). `bodyText` already
 * contains the full display title interpolated by `t()`, so a long user title
 * increases the wrapped body line count; extreme titles hit `MAX_SEAT`.
 * No scroll viewport: the seat covers every wrapped line at 320 px.
 */
export function archiveDialogCopySeat(titleText: string, bodyText: string): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    MAX_SEAT,
    Math.max(MIN_SEAT, TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines),
  )
}

/**
 * The archive confirmation of the chat menu (spec 15 MV-04, spec 09). It is a
 * modal `alertdialog`: focus moves to the acknowledgement on open, `Tab` wraps
 * inside the dialog, and `Escape` takes the same cancel path as the button —
 * except while a write is in flight, when it is a no-op like the buttons.
 * The confirm stays disabled until the acknowledgement is checked; the caller
 * restores focus to the menu trigger on close. Only the h2 + p copy is painted
 * by the `openchat-archive-dialog-copy` Rune island; the dialog role, labels,
 * focus cycle, acknowledgement, error banner and buttons stay 100% host DOM.
 */
export function ArchiveSessionDialog({
  title,
  busy,
  failed,
  onCancel,
  onConfirm,
}: {
  /** Display title of the chat being archived. */
  title: string
  busy: boolean
  failed: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  const ackRef = useRef<HTMLInputElement>(null)
  const [acknowledged, setAcknowledged] = useState(false)

  useEffect(() => {
    ackRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onCancel, busy])

  // A modal dialog owns Tab: the cycle wraps between its first and last control.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "input:not([disabled]), button:not([disabled])",
      ) ?? [],
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      event.preventDefault()
      dialogRef.current?.focus()
      return
    }
    const active = document.activeElement
    const inside = dialogRef.current?.contains(active) === true
    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault()
        last.focus()
      }
    } else if (!inside || active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  const titleText = t("chat.archiveTitle")
  const bodyText = t("chat.archiveBody", { title })
  const seat = archiveDialogCopySeat(titleText, bodyText)
  const seatStyle = { "--archive-dialog-copy-seat": `${seat}px` } as CSSProperties

  return (
    <div
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="chat-archive-title"
      aria-describedby="chat-archive-body"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="chat-archive-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-app/70 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex w-full max-w-md flex-col gap-3 rounded-card border border-subtle bg-elevated p-4">
        <div className="relative h-[var(--archive-dialog-copy-seat)]" style={seatStyle}>
          <h2 id="chat-archive-title" className="text-base font-semibold">
            {titleText}
          </h2>
          <p id="chat-archive-body" className="text-sm text-secondary">
            {bodyText}
          </p>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-archive-dialog-copy"
              props={{ titleText, bodyText, seat }}
              className="h-[var(--archive-dialog-copy-seat)] w-full"
            />
          </div>
        </div>
        <label id="chat-archive-ack-label" className="flex items-start gap-2 text-sm">
          <input
            ref={ackRef}
            type="checkbox"
            data-testid="chat-archive-ack"
            checked={acknowledged}
            disabled={busy}
            onChange={(event) => setAcknowledged(event.target.checked)}
            className="checkbox checkbox-sm mt-0.5"
          />
          <span>{t("chat.archiveAck")}</span>
        </label>
        {failed ? <ErrorBanner message={t("chat.archiveFailed")} /> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            data-testid="chat-archive-cancel"
            onClick={onCancel}
            disabled={busy}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("chat.archiveCancel")}
          </button>
          <button
            type="button"
            data-testid="chat-archive-confirm"
            aria-describedby="chat-archive-ack-label"
            onClick={onConfirm}
            disabled={busy || !acknowledged}
            className="btn btn-error btn-sm pointer-coarse:min-h-11"
          >
            {t("chat.archiveConfirm")}
          </button>
        </div>
      </div>
    </div>
  )
}
