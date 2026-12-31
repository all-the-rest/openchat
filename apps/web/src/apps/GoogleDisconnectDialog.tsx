import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

/**
 * The Google disconnect confirmation of `/apps` (#87, spec 09). Mirrors the
 * remove-server dialog: a modal `alertdialog`, focus on the safe Cancel
 * action on open, Tab wraps inside, Escape cancels except while the
 * disconnect runs. Disconnecting revokes the grant at Google and deletes
 * the stored tokens host-side, so it confirms like a destructive action.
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
        <h2 id="apps-google-disconnect-title" className="text-base font-semibold">
          {t("apps.google.disconnectTitle")}
        </h2>
        <p id="apps-google-disconnect-body" className="text-sm text-secondary">
          {t("apps.google.disconnectBody")}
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
