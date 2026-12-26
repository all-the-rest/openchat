import type { CSSProperties, ReactNode } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { DiagnosticsLink } from "../components/DiagnosticsLink"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Shared loading / error / empty seats for `/library` and `/images`
 * (spec 02: every route defines all three). Presentational only — each page
 * owns its load, its retry focus settling (`useSettleFocus`) and its primary
 * action; these blocks just render the state the page is in.
 */

/**
 * Skeleton placeholders (search/transcript precedent): rows for the list
 * seat, fixed-aspect tiles for the gallery seat. Purely visual and hidden
 * from assistive tech (`aria-hidden`): the single polite loading
 * announcement is the page's always-mounted park status region, which
 * carries the loading text while this shows.
 */
export function LibrarySkeleton({
  testId,
  variant,
}: {
  testId: string
  variant: "rows" | "grid"
}) {
  return (
    <div aria-hidden="true" data-testid={testId} className="flex flex-col gap-2">
      {variant === "rows" ? (
        <div className="flex flex-col gap-1.5">
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
          <div className="skeleton h-14 w-full" />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <div className="skeleton aspect-[4/3] w-full" />
          <div className="skeleton aspect-[4/3] w-full" />
          <div className="skeleton aspect-[4/3] w-full" />
          <div className="skeleton aspect-[4/3] w-full" />
        </div>
      )}
    </div>
  )
}

/** Fixed-code load failure with the page's retry button (focus-settled by the caller). */
export function LibraryError({
  message,
  retryLabel,
  retryTestId,
  onRetry,
}: {
  message: string
  retryLabel: string
  retryTestId: string
  onRetry(): void
}) {
  return (
    <div className="flex flex-col items-start gap-2">
      <ErrorBanner message={message} />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid={retryTestId}
          onClick={onRetry}
          className="btn btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {retryLabel}
        </button>
        <DiagnosticsLink />
      </div>
    </div>
  )
}

// Narrowest text column at a 320 px viewport: 320 - 2*16 (`px-4` on the page
// container) - 2*1 (card `border`) - 2*20 (card `p-5`) = 246 pt. Resolved
// `system-ui` (DejaVu Sans) measures the long en/de strings conservatively at
// ~8.5 pt/char semibold and ~7.4 pt/char regular, so ~10.25 pt/char (24 title
// columns) and ~8.8 pt/char (28 body columns) cover the wrapped line counts.
const TITLE_COLUMNS = 24
const BODY_COLUMNS = 28
const LINE_HEIGHT = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 4 // mt-1

/**
 * Exact island canvas height in points for the title + body copy of
 * `LibraryEmpty`, mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/library_empty_copy.rs` (44..=200). The overlay starts at
 * the card's content top (after `p-5`) and covers only the `h2` + `p` block,
 * never the `mt-3` children area or the card's bottom padding: 20 pt per
 * `text-sm` line, 4 pt `mt-1` between title and body. No scroll viewport: the
 * seat fits every wrapped line at 320 px and the island has no tab stops.
 */
export function libraryEmptySeat(titleText: string, bodyText: string): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    200,
    Math.max(44, LINE_HEIGHT * titleLines + COPY_GAP + LINE_HEIGHT * bodyLines),
  )
}

/** The page-level empty state: one title, one line, one primary action (`children`). */
export function LibraryEmpty({
  testId,
  title,
  body,
  children,
}: {
  testId: string
  title: string
  body: string
  children?: ReactNode
}) {
  const seat = libraryEmptySeat(title, body)
  const seatStyle = { "--library-empty-seat": `${seat}px` } as CSSProperties
  return (
    <section data-testid={testId} className="rounded-card border border-subtle bg-surface p-5">
      <div className="relative h-[var(--library-empty-seat)]" style={seatStyle}>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-muted">{body}</p>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-library-empty-copy"
            props={{ titleText: title, bodyText: body, seat }}
            className="h-[var(--library-empty-seat)] w-full"
          />
        </div>
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </section>
  )
}
