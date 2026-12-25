import { useEffect, useRef, type CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { CloseIcon } from "./icons"
import { SHORTCUT_GROUPS, SHORTCUTS } from "./shortcuts"

const HEADING_LINE = 17
const DL_MARGIN = 8
const ROW_HEIGHT = 26
const ROW_GAP = 8
const MAX_GROUP_ROWS = 12

/**
 * Exact `h3` + `dl` wrapper height in points, mirrored by `expected_seat` in
 * `apps/web-rune/src/shortcuts_help_group.rs`: one `text-xs` heading line (17)
 * + `mt-2` (8) + n `text-sm` rows whose height is driven by the inline-flex
 * `<kbd>` border box (`20` line-height + `py-0.5` 4 + `border` 2 = 26) +
 * (n - 1) `gap-2` (8). Group headings are short localized task names that stay
 * on one line.
 */
export function shortcutsGroupSeat(
  headingText: string,
  rows: readonly (readonly [string, string])[],
): number {
  if (!headingText.trim() || rows.length < 1 || rows.length > MAX_GROUP_ROWS) {
    throw new Error("invalid shortcuts group seat inputs")
  }
  return HEADING_LINE + DL_MARGIN + rows.length * ROW_HEIGHT + (rows.length - 1) * ROW_GAP
}

/**
 * Small modal overlay listing the shell's keyboard shortcuts (spec 09). It is
 * opened with Ctrl/Cmd+/ from the shell, owns focus while open and restores it
 * to the opener when it closes. Each group's `h3` + `dl` content is also
 * painted by one `openchat-shortcuts-help-group` Rune island; the modal shell,
 * focus, close button, dialog aria, scrim click and accessible fallback stay
 * entirely in React.
 */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const lastFocused = useRef<HTMLElement | null>(null)

  // The shell makes `app-content` inert in the same commit that opens this
  // dialog, which blurs the opener to <body> before passive effects run. Track
  // focus continuously so we can restore to the real opener.
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const el = event.target
      if (el instanceof HTMLElement && el !== document.body && !dialogRef.current?.contains(el)) {
        lastFocused.current = el
      }
    }
    document.addEventListener("focusin", track)
    return () => document.removeEventListener("focusin", track)
  }, [])

  useEffect(() => {
    if (!open) return
    previousFocus.current = lastFocused.current
    closeRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onClose()
        return
      }
      // The close button is the only focusable control; contain Tab so focus
      // cannot escape to the skip link (a sibling outside the inert app shell).
      if (event.key === "Tab" && closeRef.current) {
        event.preventDefault()
        closeRef.current.focus()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [open, onClose])

  useEffect(() => {
    if (open) return
    const target = previousFocus.current
    if (!target) return
    previousFocus.current = null
    if (target.isConnected) target.focus()
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-scrim ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-[max(12vh,env(safe-area-inset-top))]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-help-title"
        data-testid="shortcuts-help"
        className="max-h-[calc(100dvh_-_max(12vh,env(safe-area-inset-top))_-_1rem)] w-full max-w-md overflow-y-auto rounded-card border border-subtle bg-elevated px-4 pb-4 shadow-xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-elevated pt-4">
          <h2 id="shortcuts-help-title" className="text-base font-semibold">
            {t("shortcuts.title")}
          </h2>
          <button
            type="button"
            ref={closeRef}
            data-testid="shortcuts-help-close"
            onClick={onClose}
            aria-label={t("shortcuts.close")}
            className="btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-4">
          {SHORTCUT_GROUPS.map((group) => {
            const entries = SHORTCUTS.filter((entry) => entry.group === group.id)
            if (entries.length === 0) return null
            const headingID = `shortcuts-group-${group.id}`
            // Host-side uppercase mirrors the CSS `uppercase` transform on h3
            // so the island receives the exact displayed heading string.
            const headingText = t(group.label).toUpperCase()
            const rows = entries.map((entry): [string, string] => [t(entry.label), t(entry.keys)])
            const seat = shortcutsGroupSeat(headingText, rows)
            const seatStyle = {
              height: `${seat}px`,
              "--shortcuts-group-seat": `${seat}px`,
            } as CSSProperties
            return (
              <section
                key={group.id}
                aria-labelledby={headingID}
                data-testid={`shortcuts-group-${group.id}`}
              >
                <div className="relative" style={seatStyle}>
                  <h3
                    id={headingID}
                    className="text-xs font-semibold uppercase tracking-wide text-muted"
                  >
                    {t(group.label)}
                  </h3>
                  <dl className="mt-2 flex flex-col gap-2">
                    {entries.map((entry) => (
                      <div
                        key={entry.id}
                        data-testid={`shortcut-${entry.id}`}
                        className="flex items-center justify-between gap-3"
                      >
                        <dt className="min-w-0 truncate text-sm text-secondary">{t(entry.label)}</dt>
                        <dd className="shrink-0 text-sm text-muted">
                          <kbd className="inline-flex items-center rounded-row border border-subtle px-1.5 py-0.5">
                            {t(entry.keys)}
                          </kbd>
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                    <RuneSurface
                      island="openchat-shortcuts-help-group"
                      props={{ headingText, rows, seat }}
                      className="h-[var(--shortcuts-group-seat)] w-full"
                    />
                  </div>
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
