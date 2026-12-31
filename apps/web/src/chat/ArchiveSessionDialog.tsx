import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"

/**
 * The archive confirmation of the chat menu (spec 15 MV-04, spec 09). It is a
 * modal `alertdialog`: focus moves to the acknowledgement on open, `Tab` wraps
 * inside the dialog, and `Escape` takes the same cancel path as the button —
 * except while a write is in flight, when it is a no-op like the buttons.
 * The confirm stays disabled until the acknowledgement is checked; the caller
 * restores focus to the menu trigger on close.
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
        <h2 id="chat-archive-title" className="text-base font-semibold">
          {t("chat.archiveTitle")}
        </h2>
        <p id="chat-archive-body" className="text-sm text-secondary">
          {t("chat.archiveBody", { title })}
        </p>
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
