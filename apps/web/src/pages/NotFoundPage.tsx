import { useEffect } from "react"
import { Link, useLocation } from "react-router-dom"
import { useT } from "../i18n/provider"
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
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
          {title}
        </h1>
        <p className="max-w-full break-all text-sm text-muted">
          {t("notFound.description", { path: boundedNotFoundPath(location.pathname) })}
        </p>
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
