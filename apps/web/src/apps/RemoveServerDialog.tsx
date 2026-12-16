import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

/**
 * The removal confirmation of `/apps` (#70, spec 09). It is a modal
 * `alertdialog`: focus moves to the safe Cancel action on open, `Tab` wraps
 * inside the dialog, and `Escape` takes the same cancel path as the button
 * except while the delete runs. The page restores focus to the row button
 * that opened it.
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
        <h2 id="apps-remove-title" className="text-base font-semibold">
          {t("apps.remove.title", { server: serverLabel })}
        </h2>
        <p id="apps-remove-body" className="text-sm text-secondary">
          {t("apps.remove.body")}
        </p>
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
