import { useMemo, useRef } from "react"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { useHeadingFocus, useSettleFocus } from "../settings/useSettleFocus"
import { ImageGallery } from "./ImageGallery"
import { LibraryEmpty, LibraryError, LibrarySkeleton } from "./LibraryStates"
import { partitionLibraryArtifacts } from "./libraryGroups"
import {
  IMAGES_FOCUS_KEY,
  IMAGES_SCROLL_KEY,
  useRestoreFocus,
  useScrollRestoration,
} from "./scrollRestore"
import { useArtifacts } from "./useArtifacts"

/**
 * `/images` (MV-07, #83) — the gallery as its own page, reusing the embedded
 * gallery component from `/library` (one implementation, two seats). The
 * data is the same single artifacts read; the seat shows only the trusted
 * image partition, as thumbnails linking to the existing viewer with this
 * page recorded as the return seat. Scroll restoration is the shared
 * session-storage mechanism keyed to this page (see `scrollRestore.ts`).
 *
 * Empty adjudication: with no images the primary action goes back to
 * `/library` (the parent seat, which carries its own primary to `/` when it
 * is empty too) rather than to a new chat — the documents the agent wrote
 * may well be there even when no image is.
 */
export function ImagesPage() {
  const t = useT()
  const { status, items, load } = useArtifacts()
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const statusMirror = useRef(status)
  statusMirror.current = status
  const { statusProps, park, settle } = useSettleFocus([status])
  const images = useMemo(() => partitionLibraryArtifacts(items).images, [items])
  const scroll = useScrollRestoration(IMAGES_SCROLL_KEY, status === "ready")
  // Same arrival semantics as `/library`: fresh arrival focuses the
  // heading; a viewer return refocuses the opener tile displaced-only.
  const arrival = useRestoreFocus({
    scrollKey: IMAGES_SCROLL_KEY,
    focusKey: IMAGES_FOCUS_KEY,
    ready: status === "ready",
    headingRef,
  })
  const headingFocusRef = useHeadingFocus(arrival.scroll === 0 && !arrival.focusId)

  // Same retry focus pattern as `/library`: park on the status region, then
  // settle displaced-only to the restored Retry or to the heading.
  const retry = () => {
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="images-retry"]') ?? headingRef.current,
      () => statusMirror.current !== "loading",
    )
    void load()
  }

  return (
    <div
      ref={scroll.scrollRef}
      data-testid="images-scroll"
      onScroll={scroll.onScroll}
      aria-busy={status === "loading"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-5 px-4 py-6">
        <header className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              ref={(element) => {
                headingRef.current = element
                headingFocusRef.current = element
              }}
              tabIndex={-1}
              className="min-w-0 flex-1 text-lg font-semibold outline-none"
            >
              {t("images.title")}
            </h1>
            <Link
              to="/library"
              data-testid="images-back-to-library"
              className="btn btn-ghost btn-sm min-h-[44px]"
            >
              {t("library.back")}
            </Link>
          </div>
          <p className="text-sm text-muted">{t("images.description")}</p>
        </header>

        <p
          {...statusProps}
          role="status"
          aria-live="polite"
          data-testid="images-status"
          className="min-h-5 text-sm text-muted outline-none"
        >
          {status === "loading" ? t("images.loading") : ""}
        </p>

        {status === "loading" ? (
          <LibrarySkeleton testId="images-loading" variant="grid" />
        ) : status === "error" ? (
          <LibraryError
            message={t("images.loadFailed")}
            retryLabel={t("artifacts.retry")}
            retryTestId="images-retry"
            onRetry={retry}
          />
        ) : images.length === 0 ? (
          <LibraryEmpty
            testId="images-empty"
            title={t("images.emptyTitle")}
            body={t("images.emptyBody")}
          >
            <Link to="/library" data-testid="images-empty-action" className="btn btn-primary btn-sm min-h-[44px]">
              {t("library.back")}
            </Link>
          </LibraryEmpty>
        ) : (
          <ImageGallery artifacts={images} viewerReturnTo="/images" showHeading={false} />
        )}
      </div>
    </div>
  )
}
