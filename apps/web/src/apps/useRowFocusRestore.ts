import { useEffect, useRef, type RefObject } from "react"
import type { AppAction } from "./types"

/** The row action whose button must regain focus once the action settles. */
export interface PendingRowFocus {
  name: string
  action: AppAction
}

/**
 * A row action disables its own button while running (global busy), which
 * drops focus to <body>. Once the action settles and buttons re-enable,
 * restore focus to the same action button when it still exists (the
 * SearchPage unarchive pattern), else to the row's status badge, else the
 * page heading — but ONLY when focus is actually displaced (on <body> or
 * inside the apps region) and `canRestore()` allows it at settle time: while
 * a modal dialog is open the restore must never yank focus behind it. The
 * pending flag is consumed exactly once either way.
 */
export function useRowFocusRestore(
  busy: unknown,
  pending: RefObject<PendingRowFocus | null>,
  region: RefObject<HTMLDivElement | null>,
  heading: RefObject<HTMLHeadingElement | null>,
  canRestore: () => boolean,
): void {
  const canRestoreRef = useRef(canRestore)
  canRestoreRef.current = canRestore

  useEffect(() => {
    if (busy !== null && busy !== undefined) return
    const pendingFocus = pending.current
    if (pendingFocus === null) return
    pending.current = null
    if (!canRestoreRef.current()) return
    const active = document.activeElement
    const displaced =
      active === null ||
      active === document.body ||
      (active instanceof Node && region.current?.contains(active) === true) ||
      active === heading.current
    if (!displaced) return
    const root = region.current
    const button = Array.from(
      root?.querySelectorAll<HTMLElement>("[data-apps-action]") ?? [],
    ).find(
      (element) =>
        element.dataset.appsAction === pendingFocus.action &&
        element.dataset.appsServer === pendingFocus.name &&
        !(element as HTMLButtonElement).disabled,
    )
    if (button !== undefined) {
      button.focus()
      return
    }
    const row = Array.from(root?.querySelectorAll<HTMLElement>("[data-apps-row]") ?? []).find(
      (element) => element.dataset.appsRow === pendingFocus.name,
    )
    const status = row?.querySelector<HTMLElement>('[data-testid="apps-server-status"]')
    if (status !== undefined && status !== null) status.focus()
    else heading.current?.focus()
  }, [busy, pending, region, heading])
}
