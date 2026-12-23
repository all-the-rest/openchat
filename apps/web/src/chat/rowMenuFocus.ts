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

/** Restores focus after the store update committed: own row first, else neighbour. */
export function restoreRowFocus(sessionID: string, neighbour: HTMLElement | null): void {
  const neighbourID = neighbour?.dataset.sessionId
  // The store update commits after the current async turn; a macrotask runs
  // after that commit without waiting for a rendered frame, whose timer can be
  // delayed under load. Re-query the neighbour by id because a re-render may
  // replace the captured node.
  setTimeout(() => {
    const row = document.querySelector<HTMLElement>(
      `[data-testid="session-row-menu"][data-session-id="${sessionID}"]`,
    )
    // A collapsed section keeps its list mounted under `hidden`; focusing a
    // hidden row silently does nothing, so fall through to the neighbour.
    if (row && !row.closest("[hidden]")) {
      row.focus()
      return
    }
    const next = neighbourID
      ? document.querySelector<HTMLElement>(
          `[data-testid="session-row-menu"][data-session-id="${neighbourID}"]`,
        )
      : neighbour
    if (next && !next.closest("[hidden]")) next.focus()
  }, 0)
}
