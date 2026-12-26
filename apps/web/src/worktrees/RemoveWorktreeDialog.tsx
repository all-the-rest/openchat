import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import type { WorktreeInfo } from "@openchat/contracts"
import { RuneSurface } from "../rune/RuneSurface"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"

export type RemoveProblem = "dirty" | "unknown" | "failed"

// Narrowest dialog copy column: 320 px viewport − 32 pt fixed inset
// `ps/pe-[max(1rem,env(safe-area-inset-*))]` − 32 pt card `p-4` − 2 pt card
// `border-subtle` = 254 pt. All three estimates use 18 Unicode code points per
// line: 254 / 18 = 14.1 pt per column, wider than a full-em glyph at the
// 16 px title size (12 pt) or 14 px body size (10.5 pt). This leaves margin
// for wide CJK and emoji glyphs; ZWJ sequences are conservatively counted by
// their members.
const TITLE_COLUMNS = 18
const BODY_COLUMNS = 18
const DIRTY_COLUMNS = 18
const TITLE_LINE = 24 // --text-base--line-height: 1.5rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 12 // flex-col gap-3
const MIN_SEAT = 88 // one title line + gap-3 + one body line + gap-3 + one dirty line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the h2 + two p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/remove_worktree_copy.rs` (88..=320). `bodyText` already
 * contains the full directory interpolated by `t()`, so a long directory
 * increases the wrapped body line count. Return null instead of clipping when
 * the uncapped height exceeds the canvas limit; the host then shows the DOM
 * copy and makes the dialog card scrollable.
 */
export function removeWorktreeCopySeat(
  titleText: string,
  bodyText: string,
  dirtyBodyText: string,
): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const dirtyLines = Math.max(1, Math.ceil([...dirtyBodyText].length / DIRTY_COLUMNS))
  const required = TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines + COPY_GAP + BODY_LINE * dirtyLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

/**
 * The removal confirmation of `/worktrees` (spec 06, FR-23). It is a modal
 * `alertdialog`: focus moves to the safe Cancel action on open, `Tab` wraps
 * inside the dialog, and `Escape` takes the same cancel path as the button.
 * The page restores focus to the row that opened it. The h2 + two p copy is
 * painted by the `openchat-remove-worktree-copy` Rune island when it fits the
 * capped canvas; oversized copy stays visible in host DOM inside a scrollable
 * card. The dialog role, labels, focus cycle, error banner and buttons stay
 * 100% host DOM.
 */
export function RemoveWorktreeDialog({
  target,
  removing,
  problem,
  onCancel,
  onRemove,
}: {
  target: WorktreeInfo
  removing: boolean
  problem: RemoveProblem | null
  onCancel: () => void
  onRemove: (force: boolean) => void
}) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      onCancel()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onCancel])

  // A modal dialog owns Tab: the cycle wraps between its first and last button.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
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

  const titleText = t("worktrees.remove.title")
  const bodyText = t("worktrees.remove.body", { directory: target.directory })
  const dirtyBodyText = t("worktrees.remove.dirtyBody")
  const seat = removeWorktreeCopySeat(titleText, bodyText, dirtyBodyText)
  const copyClassName = seat === null ? "flex flex-col gap-3" : "relative flex flex-col gap-3"
  const cardScrollClassName = seat === null ? "max-h-[calc(100dvh-2rem)] overflow-y-auto" : ""

  return (
    <div
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="worktree-remove-title"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="worktree-remove-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-app/70 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <div className={`flex w-full max-w-md flex-col gap-3 rounded-card border border-subtle bg-elevated p-4 ${cardScrollClassName}`}>
        <div
          className={copyClassName}
          style={seat === null ? undefined : { height: `${seat}px` }}
        >
          <h2 id="worktree-remove-title" className="break-words text-base font-semibold">
            {titleText}
          </h2>
          <p className="break-words text-sm text-secondary">{bodyText}</p>
          <p className="break-words text-sm text-secondary">{dirtyBodyText}</p>
          {seat === null ? null : (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <RuneSurface
                island="openchat-remove-worktree-copy"
                props={{ titleText, bodyText, dirtyBodyText, seat }}
                className="h-full w-full"
              />
            </div>
          )}
        </div>
        {problem === null ? null : (
          <ErrorBanner
            message={
              problem === "dirty"
                ? t("worktrees.remove.dirty")
                : problem === "unknown"
                  ? t("worktrees.remove.unknown")
                  : t("worktrees.remove.failed")
            }
          />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            ref={cancelRef}
            onClick={onCancel}
            disabled={removing}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("worktrees.remove.cancel")}
          </button>
          <button
            type="button"
            data-testid="worktree-remove-confirm"
            onClick={() => onRemove(false)}
            disabled={removing}
            className="btn btn-sm pointer-coarse:min-h-11"
          >
            {removing ? t("worktrees.remove.busy") : t("worktrees.remove.confirm")}
          </button>
          <button
            type="button"
            data-testid="worktree-remove-force"
            onClick={() => onRemove(true)}
            disabled={removing}
            className="btn btn-error btn-sm pointer-coarse:min-h-11"
          >
            {t("worktrees.remove.force")}
          </button>
        </div>
      </div>
    </div>
  )
}
