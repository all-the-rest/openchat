import type { CSSProperties } from "react"
import { useEffect } from "react"
import { Link, useLocation } from "react-router-dom"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useHeadingFocus } from "../settings/useSettleFocus"

/**
 * The requested path is echoed in the explanation so a mistyped deep link is
 * visible as such, but it is user input: it renders as a plain React text
 * node (never markup) and is bounded to this many code points, after which
 * an ellipsis marks the cut. Search and hash are deliberately excluded —
 * showing only the pathname cannot leak a query the owner typed elsewhere.
 */
export const NOT_FOUND_PATH_LIMIT = 80

export function boundedNotFoundPath(pathname: string): string {
  const points = [...pathname]
  if (points.length <= NOT_FOUND_PATH_LIMIT) return pathname
  return `${points.slice(0, NOT_FOUND_PATH_LIMIT).join("")}…`
}

// ≤15 columns ≈ ≥14.8 pt per glyph at 25 pt semibold: the resolved
// `system-ui` (DejaVu Sans Bold on Linux) measures the de title at
// 294.7 pt > 288 pt column, i.e. 2 lines — 20 columns would under-size it.
const TITLE_COLUMNS = 15
const BODY_COLUMNS = 30 // ~7 pt per glyph at 14 pt in the same 288 pt column
const TITLE_LINE = 33 // --text-2xl--line-height: 2.0625rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 16 // gap-4

/**
 * Exact island canvas height in points for the title + description copy,
 * mirrored by `MIN_SEAT`/`MAX_SEAT` in `apps/web-rune/src/not_found_copy.rs`
 * (69..=320). 33 pt per `text-2xl` title line at 15 conservative columns
 * (de "Seite nicht gefunden" wraps to 2 lines at 320 px under the resolved
 * system-ui metrics), plus `gap-4` (16 pt) plus 20 pt per `text-sm` body line over 30
 * conservative columns in the ~288 pt narrow text column; the body is the
 * localized template plus the bounded 80-code-point path + ellipsis (~130
 * chars worst case en/de). No scroll viewport: the seat covers every wrapped
 * line at 320 px and 390 px, and the island has no focusable nodes.
 */
export function notFoundCopySeat(titleText: string, bodyText: string): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    320,
    Math.max(69, TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines),
  )
}

/**
 * Catch-all view (MV-06, #82): an unknown path inside the protected shell
 * renders here at its own URL instead of silently redirecting to `/`.
 * Static by design — no fetch, no loading or error state of its own.
 *
 * Arrival semantics follow the settings route-change precedent
 * (`useHeadingFocus`): the sole `h1` is `tabIndex={-1}` and receives focus
 * on mount, because this view has no autofocus control of its own (the
 * landing `h1` stays unfocusable only because the composer autofocus owns
 * arrival there). The document title announces the not-found state for the
 * visit and the previous title is restored on unmount; there is no other
 * `document.title` handling in the app to reuse.
 */
export function NotFoundPage() {
  const t = useT()
  const location = useLocation()
  const headingRef = useHeadingFocus()
  const title = t("notFound.title")
  const bodyText = t("notFound.description", {
    path: boundedNotFoundPath(location.pathname),
  })
  const seat = notFoundCopySeat(title, bodyText)
  const seatStyle = { "--not-found-copy-seat": `${seat}px` } as CSSProperties

  useEffect(() => {
    const previous = document.title
    document.title = title
    return () => {
      document.title = previous
    }
  }, [title])

  return (
    <div data-testid="not-found" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[768px] flex-1 flex-col items-center justify-center gap-4 px-4 py-10 text-center">
        <div
          className="relative flex h-[var(--not-found-copy-seat)] w-full flex-col items-center gap-4"
          style={seatStyle}
        >
          <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {title}
          </h1>
          <p className="max-w-full break-all text-sm text-muted">{bodyText}</p>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-not-found-copy"
              props={{ titleText: title, bodyText, seat }}
              className="h-[var(--not-found-copy-seat)] w-full"
            />
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Link to="/" className="btn btn-primary min-h-[44px]">
            {t("notFound.newChat")}
          </Link>
          <Link to="/search" className="btn btn-ghost min-h-[44px]">
            {t("notFound.searchChats")}
          </Link>
        </div>
      </div>
    </div>
  )
}
