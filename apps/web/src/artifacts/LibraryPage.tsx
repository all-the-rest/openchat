import { useMemo, useRef } from "react"
import type { CSSProperties } from "react"
import type { ArtifactResponse } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { useArtifactOriginPin } from "../surface/SurfaceProvider"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useHeadingFocus, useSettleFocus } from "../settings/useSettleFocus"
import { formatArtifactDate, formatBytes } from "./files"
import { ImageGallery } from "./ImageGallery"
import { LibraryEmpty, LibraryError, LibrarySkeleton } from "./LibraryStates"
import { partitionLibraryArtifacts } from "./libraryGroups"
import {
  LIBRARY_FOCUS_KEY,
  LIBRARY_SCROLL_KEY,
  saveFocusArtifact,
  usePinSettleFocus,
  useRestoreFocus,
  useScrollRestoration,
} from "./scrollRestore"
import { useArtifacts } from "./useArtifacts"

// Narrowest 288 pt library column (`max-w-[768px] px-4` at a 320 px viewport).
// Mirrored in `library_page_header_copy.rs`: 16 heading columns = 18.00 pt/col
// (≥ one full-width 18 px glyph), 20 description columns = 14.40 pt/col
// (≥ one full-width 14 px glyph).
const HEADING_COLUMNS = 16
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 28 // --text-lg--line-height: 1.75rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // gap-1
export const LIBRARY_PAGE_HEADER_COPY_MIN_SEAT = 52
export const LIBRARY_PAGE_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `library_page_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function libraryPageHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > LIBRARY_PAGE_HEADER_COPY_MAX_SEAT ? null : Math.max(LIBRARY_PAGE_HEADER_COPY_MIN_SEAT, required)
}

/**
 * `/library` (MV-07, #83) — the unified list in the 768 px column: documents,
 * the image gallery section and files, partitioned from the one artifacts
 * read by `partitionLibraryArtifacts`. A section with no items is omitted
 * (the `ImageGallery`/`ChatFilesContent` precedent), never a placeholder heading.
 * Every row and thumbnail opens the existing `/artifacts/:id` viewer, with
 * the return seat recorded so the viewer's back link comes here; the scroll
 * position itself is restored by `useScrollRestoration` on remount.
 */
export function LibraryPage() {
  const t = useT()
  const { status, items, load } = useArtifacts()
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const statusMirror = useRef(status)
  statusMirror.current = status
  const { statusProps, park, settle } = useSettleFocus([status])
  const artifactOrigin = useArtifactOriginPin()
  const groups = useMemo(
    () => partitionLibraryArtifacts(items, artifactOrigin),
    [items, artifactOrigin],
  )
  const scroll = useScrollRestoration(LIBRARY_SCROLL_KEY, status === "ready")
  // Arrival focus (fix round): a fresh arrival (no stored scroll/opener)
  // focuses the heading; a viewer return refocuses the opener row (or the
  // heading, without scrolling, when the opener is gone). The heading gate
  // is disabled whenever a restore is pending so it cannot fight it.
  const arrival = useRestoreFocus({
    scrollKey: LIBRARY_SCROLL_KEY,
    focusKey: LIBRARY_FOCUS_KEY,
    ready: status === "ready",
    headingRef,
  })
  const headingFocusRef = useHeadingFocus(arrival.scroll === 0 && !arrival.focusId)
  // Pin settle (A2): info answering swaps partition seats; settle focus
  // to the heading only if the swap unmounted the focused element.
  usePinSettleFocus({ pin: artifactOrigin, headingRef, scopeRef: scroll.scrollRef })

  // Retry parks focus on the always-mounted status region while loading
  // unmounts the button, then settles displaced-only: back to the restored
  // Retry when the read fails again, else to the heading (connectors precedent).
  const retry = () => {
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="library-retry"]') ?? headingRef.current,
      () => statusMirror.current !== "loading",
    )
    void load()
  }

  const headingText = t("library.title")
  const descriptionText = t("library.description")
  const seat = libraryPageHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--library-page-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <div
      ref={scroll.scrollRef}
      data-testid="library-scroll"
      onScroll={scroll.onScroll}
      aria-busy={status === "loading"}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-5 px-4 py-6">
        <header
          className={seat === null ? "flex flex-col gap-1" : "relative flex flex-col gap-1 min-h-[var(--library-page-header-copy-seat)]"}
          style={seatStyle}
        >
          <h1
            ref={(element) => {
              headingRef.current = element
              headingFocusRef.current = element
            }}
            tabIndex={-1}
            className="text-lg font-semibold outline-none break-words"
          >
            {headingText}
          </h1>
          <p className="text-sm text-muted break-words">{descriptionText}</p>
          {seat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--library-page-header-copy-seat)]"
            >
              <RuneSurface
                island="openchat-library-page-header-copy"
                props={{ headingText, descriptionText, seat }}
                className="h-[var(--library-page-header-copy-seat)] w-full"
              />
            </div>
          )}
        </header>

        <p
          {...statusProps}
          role="status"
          aria-live="polite"
          data-testid="library-status"
          className="min-h-5 text-sm text-muted outline-none"
        >
          {status === "loading" ? t("library.loading") : ""}
        </p>

        {status === "loading" ? (
          <LibrarySkeleton testId="library-loading" variant="rows" />
        ) : status === "error" ? (
          <LibraryError
            message={t("library.loadFailed")}
            retryLabel={t("artifacts.retry")}
            retryTestId="library-retry"
            onRetry={retry}
          />
        ) : items.length === 0 ? (
          <LibraryEmpty
            testId="library-empty"
            title={t("library.emptyTitle")}
            body={t("library.emptyBody")}
          >
            <Link to="/" data-testid="library-empty-action" className="btn btn-primary btn-sm min-h-[44px]">
              {t("library.newChat")}
            </Link>
          </LibraryEmpty>
        ) : (
          <>
            {groups.documents.length > 0 ? (
              <ArtifactSection
                title={t("library.documentsTitle")}
                testId="library-documents"
                itemTestId="library-document-item"
                artifacts={groups.documents}
              />
            ) : null}

            {groups.images.length > 0 ? (
              <div className="flex flex-col gap-2">
                <ImageGallery
                  artifacts={groups.images}
                  artifactOrigin={artifactOrigin}
                  viewerReturnTo="/library"
                />
                <Link
                  to="/images"
                  data-testid="library-view-all-images"
                  className="inline-flex min-h-[44px] items-center text-sm underline-offset-2 hover:underline"
                >
                  {t("library.viewAllImages")}
                </Link>
              </div>
            ) : null}

            {groups.files.length > 0 ? (
              <ArtifactSection
                title={t("library.filesTitle")}
                testId="library-files"
                itemTestId="library-file-item"
                artifacts={groups.files}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

/** One ruled document/file section: metadata rows linking to the viewer. */
function ArtifactSection({
  title,
  testId,
  itemTestId,
  artifacts,
}: {
  title: string
  testId: string
  itemTestId: string
  artifacts: ArtifactResponse[]
}) {
  const t = useT()
  const { locale } = useI18n()
  return (
    <section data-testid={testId} className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="flex flex-col gap-1.5">
        {artifacts.map((artifact) => {
          const size = formatBytes(artifact.bytes, locale)
          const date = formatArtifactDate(artifact.createdAt, locale)
          return (
            <li key={artifact.id}>
              <Link
                to={`/artifacts/${artifact.id}`}
                state={{ from: "/library" }}
                data-focus-artifact={artifact.id}
                onClick={() => saveFocusArtifact(LIBRARY_FOCUS_KEY, artifact.id)}
                data-testid={itemTestId}
                aria-label={t("artifacts.openMeta", { title: artifact.title, size, date })}
                className="flex flex-col gap-1 rounded-row border border-subtle bg-surface px-3 py-2 hover:bg-hover focus-visible:bg-hover"
              >
                <span data-testid="artifact-title" className="truncate text-sm font-medium">
                  {artifact.title}
                </span>
                <span data-testid="artifact-meta" className="text-xs text-muted">
                  {t("artifacts.meta", { size, date })}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
