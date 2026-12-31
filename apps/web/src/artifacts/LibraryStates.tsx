import type { ReactNode } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { DiagnosticsLink } from "../components/DiagnosticsLink"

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
  return (
    <section data-testid={testId} className="rounded-card border border-subtle bg-surface p-5">
      <h2 className="text-sm font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">{body}</p>
      {children ? <div className="mt-3">{children}</div> : null}
    </section>
  )
}
