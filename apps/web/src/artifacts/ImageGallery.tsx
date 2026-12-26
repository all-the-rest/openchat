import type { CSSProperties } from "react"
import type { ArtifactResponse } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { isImageArtifact } from "./media"
import { IMAGES_FOCUS_KEY, LIBRARY_FOCUS_KEY, saveFocusArtifact } from "./scrollRestore"

// Narrowest 288 pt library column (`max-w-[768px] px-4` at a 320 px viewport).
// Mirrored in `image_gallery_heading_copy.rs`: 20 conservative columns =
// 14.40 pt/col (≥ one full-width 14 px glyph advance at `text-sm font-semibold`).
const HEADING_COLUMNS = 20
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
export const IMAGE_GALLERY_HEADING_COPY_MIN_SEAT = 20
export const IMAGE_GALLERY_HEADING_COPY_MAX_SEAT = 120

/** Exact canvas height mirrored by `host_seat` in `image_gallery_heading_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function imageGalleryHeadingCopySeat(headingText: string): number | null {
  const lines = Math.max(1, Math.ceil([...headingText].length / HEADING_COLUMNS))
  const required = HEADING_LINE * lines
  return required > IMAGE_GALLERY_HEADING_COPY_MAX_SEAT ? null : Math.max(IMAGE_GALLERY_HEADING_COPY_MIN_SEAT, required)
}

/**
 * The image-only view of the artifacts, shared by two seats since #83: a
 * section of `/library` and the whole of `/images` (one implementation).
 * Each thumbnail is an ordinary link, so tab/Enter work without a second
 * keyboard handler, and opening one uses the existing `/artifacts/:id`
 * viewer (which mints a fresh URL). The link records which seat it came
 * from (`viewerReturnTo`) so the viewer's back affordance returns there.
 *
 * Thumbnails carry a fixed `aspect-[4/3]` box with `object-cover`: a late
 * or failed image load never changes the tile's size, so the grid cannot
 * shift while signed URLs resolve. The `src` is the BFF-signed URL from the
 * list read — there is no thumbnail endpoint and none is needed.
 */
export function ImageGallery({
  artifacts,
  artifactOrigin = null,
  viewerReturnTo = "/library",
  showHeading = true,
}: {
  artifacts: ArtifactResponse[]
  /** Origin pin (#104, fail-closed default `null`); see `media.isTrustedArtifactUrl`. */
  artifactOrigin?: string | null
  /** Seat the viewer's back link returns to when opened from this gallery. */
  viewerReturnTo?: "/library" | "/images"
  /** The `/images` seat carries its own page heading, so it hides this `h2`. */
  showHeading?: boolean
}) {
  const t = useT()
  const images = artifacts.filter((artifact) => isImageArtifact(artifact, artifactOrigin))
  if (images.length === 0) return null
  // The seat this gallery lives in owns the opener-focus key (see
  // `useRestoreFocus`): activating a tile records it for the return remount.
  const focusKey = viewerReturnTo === "/images" ? IMAGES_FOCUS_KEY : LIBRARY_FOCUS_KEY
  const headingText = t("artifacts.galleryTitle")
  const seat = showHeading ? imageGalleryHeadingCopySeat(headingText) : null
  const seatStyle = { "--image-gallery-heading-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <section data-testid="artifact-gallery">
      {showHeading ? (
        <div
          className={seat === null ? "mb-2" : "relative mb-2 min-h-[var(--image-gallery-heading-copy-seat)]"}
          style={seatStyle}
        >
          <h2 className="text-sm font-semibold break-words">{headingText}</h2>
          {seat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--image-gallery-heading-copy-seat)]"
            >
              <RuneSurface
                island="openchat-image-gallery-heading-copy"
                props={{ headingText, seat }}
                className="h-[var(--image-gallery-heading-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      ) : null}
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {images.map((artifact) => (
          <li key={artifact.id}>
            <Link
              to={`/artifacts/${artifact.id}`}
              state={{ from: viewerReturnTo }}
              data-focus-artifact={artifact.id}
              onClick={() => saveFocusArtifact(focusKey, artifact.id)}
              data-testid="artifact-gallery-item"
              aria-label={t("artifacts.open", { title: artifact.title })}
              className="flex flex-col overflow-hidden rounded-card border border-subtle bg-surface hover:bg-hover focus-visible:bg-hover"
            >
              <img
                data-testid="artifact-gallery-image"
                src={artifact.url}
                alt={artifact.title}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="aspect-[4/3] w-full object-cover"
              />
              <span className="truncate px-2 py-1 text-xs text-base-content">{artifact.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
