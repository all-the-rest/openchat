/**
 * Focus helpers for the sidebar row menus (#208).
 *
 * Row actions change the list under the trigger: pinning remounts the row into
 * the other section, archiving and deleting remove it. Focusing synchronously
 * inside the action callback would therefore land on a detached node and drop
 * focus to `<body>`, so the trigger is looked up again after the commit and a
 * captured neighbour takes over when the row is gone.
 */

/** The trigger of the next (or previous) row, captured before an action. */
export function neighbourRowTrigger(sessionID: string): HTMLElement | null {
  const all = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="session-row-menu"]'))
  const own = all.findIndex((element) => element.dataset.sessionId === sessionID)
  if (own === -1) return null
  return all[own + 1] ?? all[own - 1] ?? null
}

/** A delayed pin move must not undo an intervening meaningful focus change. */
export function mayRestorePinFocus(sessionID: string): boolean {
  const active = document.activeElement
  if (!active || active === document.body || active === document.documentElement) return true
  return active.closest<HTMLElement>('[data-testid="session-row-menu"], [data-testid="session-row-menu-panel"]')
    ?.dataset.sessionId === sessionID
}

/** Restore focus when the list is known to have committed. */
export function focusRowNow(sessionID: string, neighbour: HTMLElement | null): void {
  const row = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="session-row-menu"]'))
    .find((element) => element.dataset.sessionId === sessionID)
  // A collapsed section may keep its list mounted under hidden.
  if (row && !row.closest("[hidden]")) {
    row.focus()
    return
  }
  if (neighbour?.isConnected && !neighbour.closest("[hidden]")) neighbour.focus()
}

/** Restore focus after an ordinary row action. Pin moves use the parent commit instead. */
export function restoreRowFocus(sessionID: string, neighbour: HTMLElement | null): void {
  requestAnimationFrame(() => focusRowNow(sessionID, neighbour))
}
