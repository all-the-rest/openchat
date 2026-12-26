import type { ArtifactResponse } from "@openchat/contracts"
import { artifactKind } from "@openchat/contracts/artifacts/mime"
import { useState, type CSSProperties } from "react"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { artifactFilename, formatArtifactDate, formatBytes, saveBlob } from "./files"
import { PdfPreview } from "./PdfPreview"
import { isImageArtifact, isPdfArtifact } from "./media"

export interface ArtifactCardProps {
  artifact: ArtifactResponse
  /**
   * Pins the image/PDF trust check to the artifact origin from `/api/info`
   * (#104): a string enforces it; omitted/`null` fails closed (the default
   * is `null` — no shape-only fallback).
   */
  artifactOrigin?: string | null
  /** Gallery/list size: thumbnails only, no nested preview frame. */
  compact?: boolean
  onOpen?(): void
}

type Kind = ReturnType<typeof artifactKind>

const KIND_KEY: Record<Kind, MessageKey> = {
  image: "artifacts.kind.image",
  pdf: "artifacts.kind.pdf",
  file: "artifacts.kind.file",
  html: "artifacts.kind.html",
}

/**
 * Conservative DejaVu-cautious columns for the 13 px `text-xs` meta line in
 * the narrowest 262 pt `card-body` column (320 px viewport − 32 pt page `px-4`
 * − 2 pt card border − 24 pt `p-3`). Both mount contexts (narrow rail and wide
 * viewer) share this bound. Mirrored by `META_COLUMNS` in
 * `apps/web-rune/src/artifact_card_copy.rs`.
 */
export const ARTIFACT_CARD_COPY_META_COLUMNS = 24
const FIRST_ROW = 20
const GAP = 8
const META_LINE = 17
export const ARTIFACT_CARD_COPY_MIN_SEAT = 45
export const ARTIFACT_CARD_COPY_MAX_SEAT = 200

/** Mirrored by `host_seat` in `apps/web-rune/src/artifact_card_copy.rs`. */
export function artifactCardCopySeat(title: string, kind: string, meta: string): number {
  void title
  void kind
  const lines = Math.max(1, Math.ceil([...meta].length / ARTIFACT_CARD_COPY_META_COLUMNS))
  return Math.min(
    ARTIFACT_CARD_COPY_MAX_SEAT,
    Math.max(ARTIFACT_CARD_COPY_MIN_SEAT, FIRST_ROW + GAP + META_LINE * lines),
  )
}

/** True when the uncapped copy height fits the island's 200 pt canvas cap. */
export function artifactCardCopyMounts(title: string, kind: string, meta: string): boolean {
  void title
  void kind
  const lines = Math.max(1, Math.ceil([...meta].length / ARTIFACT_CARD_COPY_META_COLUMNS))
  return FIRST_ROW + GAP + META_LINE * lines <= ARTIFACT_CARD_COPY_MAX_SEAT
}

/** A download never navigates to the signed URL and leaves no signed link behind. */
function useDownload(artifact: ArtifactResponse) {
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  const download = async () => {
    if (downloading) return
    setDownloading(true)
    setFailed(false)
    try {
      const blob = await api.artifactDownload(artifact.id)
      saveBlob(blob, artifactFilename(artifact.title, artifact.mime))
    } catch {
      setFailed(true)
    } finally {
      setDownloading(false)
    }
  }
  return { download, downloading, failed, dismiss: () => setFailed(false) }
}

/**
 * The one renderer for an artifact produced during a turn. Images use the
 * signed URL from the BFF — never a remote image host — with capped dimensions
 * and lazy loading. PDFs use the sandboxed preview; everything else is a plain
 * file card with the same download action.
 */
export function ArtifactCard({ artifact, artifactOrigin = null, compact = false, onOpen }: ArtifactCardProps) {
  const t = useT()
  const { locale } = useI18n()
  const { download, downloading, failed, dismiss } = useDownload(artifact)
  const image = isImageArtifact(artifact, artifactOrigin)
  const pdf = isPdfArtifact(artifact)
  const kind = artifactKind(artifact.mime)
  const kindText = t(KIND_KEY[kind])
  const metaText = t("artifacts.meta", {
    size: formatBytes(artifact.bytes, locale),
    date: formatArtifactDate(artifact.createdAt, locale),
  })
  const seat = artifactCardCopySeat(artifact.title, kindText, metaText)
  const mountsIsland = artifactCardCopyMounts(artifact.title, kindText, metaText)
  const seatStyle = { "--artifact-card-copy-seat": `${seat}px` } as CSSProperties
  const copyProps = { titleText: artifact.title, kindText, metaText, seat }

  const open = onOpen ? (
    <button type="button" onClick={onOpen} className="btn btn-sm pointer-coarse:min-h-11">
      {t("artifacts.open", { title: artifact.title })}
    </button>
  ) : (
    <Link to={`/artifacts/${artifact.id}`} className="btn btn-sm pointer-coarse:min-h-11">
      {t("artifacts.open", { title: artifact.title })}
    </Link>
  )

  const actions = (
    <div className="card-actions flex-wrap items-center gap-2">
      {open}
      <button
        type="button"
        data-testid="artifact-card-download"
        onClick={() => void download()}
        disabled={downloading}
        className="btn btn-outline btn-sm pointer-coarse:min-h-11"
      >
        {downloading ? t("artifacts.downloading") : t("artifacts.download")}
      </button>
    </div>
  )

  return (
    <section
      data-testid={image ? "artifact-image-card" : pdf ? "artifact-pdf-card" : "artifact-file-card"}
      className={`card card-sm overflow-hidden rounded-card border border-subtle bg-surface ${compact ? "w-full" : "max-w-image-card"}`}
    >
      {image ? (
        <figure className="flex justify-center bg-app">
          <img
            data-testid="artifact-image"
            src={artifact.url}
            alt={artifact.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className={`max-h-image-preview w-full object-contain ${compact ? "h-24" : ""}`}
          />
        </figure>
      ) : null}
      {pdf && !compact ? <PdfPreview artifact={artifact} artifactOrigin={artifactOrigin} /> : null}
      <div className="card-body gap-2 p-3">
        {/* Keep host text in normal flow: above the seat cap no island mounts
            and the meta can grow without covering the actions below. */}
        <div className="relative min-h-[var(--artifact-card-copy-seat)]" style={seatStyle}>
          <div className="flex items-start gap-2">
            <h3 className="card-title min-w-0 flex-1 truncate text-sm">{artifact.title}</h3>
            <span className="badge badge-outline badge-sm" data-testid="artifact-card-kind">
              {kindText}
            </span>
          </div>
          <p className="break-words text-xs text-muted">{metaText}</p>
          {mountsIsland ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--artifact-card-copy-seat)]"
            >
              <RuneSurface
                island="openchat-artifact-card-copy"
                props={copyProps}
                className="h-[var(--artifact-card-copy-seat)] w-full"
              />
            </div>
          ) : null}
        </div>
        {failed ? <ErrorBanner message={t("artifacts.downloadFailed")} onDismiss={dismiss} /> : null}
        {actions}
      </div>
    </section>
  )
}
