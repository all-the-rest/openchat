/**
 * Pending files from a shared (POST share-target) handoff (#105), shown under
 * the landing composer. They are plain `File` objects held in memory: nothing
 * is uploaded and nothing is sent before the owner submits, and the first send
 * creates the chat and uploads them through the ordinary chat-file path.
 * Removing a chip drops the file; a failed upload at send time marks it.
 *
 * Each chip's name + size + status text row is the Rune island
 * `openchat-pending-share-chip` (#165, #261): this host keeps the `<li>`, its
 * badge classes and `data-status`, the visible fallback text, `title`,
 * `formatChatFileSize` / i18n and the remove button with its handler. Only the
 * three text spans are covered by the island overlay; the button is a sibling
 * outside it so its focus ring and clicks stay host-owned.
 */
import type { CSSProperties } from "react"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { formatChatFileSize } from "./files"

/**
 * Exact daisyUI 5.8.1 `.badge` (md) border-box height in points:
 * `--size: calc(var(--size-selector, .25rem) * 6)` with
 * `--size-selector: 0.25rem` in `apps/web/src/styles.css` → 24 px. The name
 * span inherits `.badge`'s 14 px font and Tailwind preflight's unitless 1.5
 * line-height (21 pt), bounded by `py-1` (4 pt per side) and the 1 pt border
 * inside that fixed 24 pt pill; `max-w-48 truncate` keeps it one line.
 * Mirrored by `SEAT` / `MIN_SEAT` / `MAX_SEAT` in `pending_share_chip.rs`.
 */
export const PENDING_SHARE_CHIP_SEAT = 24

export interface PendingShareFilesProps {
  files: readonly File[]
  /** Names whose upload failed on the last send attempt. */
  failed: readonly string[]
  onRemove(index: number): void
}

export function PendingShareFiles({ files, failed, onRemove }: PendingShareFilesProps) {
  const t = useT()
  const { locale } = useI18n()
  if (files.length === 0) return null

  const seatStyle = {
    "--pending-share-chip-seat": `${PENDING_SHARE_CHIP_SEAT}px`,
  } as CSSProperties

  return (
    <ul
      data-testid="pending-share-files"
      aria-label={t("composer.sharedFilesLabel")}
      className="flex flex-wrap gap-1.5 px-2 pb-2"
    >
      {files.map((file, index) => {
        const isFailed = failed.includes(file.name)
        const sizeText = formatChatFileSize(file.size, locale)
        const statusText = isFailed
          ? t("composer.sharedFileFailed")
          : t("composer.sharedFilePending")
        // Files have no id; index is stable for this list's lifetime.
        return (
          <li
            key={`${index}:${file.name}`}
            data-testid="pending-share-file"
            data-status={isFailed ? "error" : "pending"}
            className={`badge gap-1.5 py-1 ${isFailed ? "badge-error" : "badge-ghost"}`}
          >
            <span
              style={seatStyle}
              className="relative inline-flex h-[var(--pending-share-chip-seat)] items-center gap-1.5"
            >
              <span
                data-testid="pending-share-file-name"
                className="max-w-48 truncate"
                title={file.name}
              >
                {file.name}
              </span>
              <span className="text-xs opacity-70">{sizeText}</span>
              <span className="text-xs">{statusText}</span>
              <span aria-hidden="true" className="pointer-events-none absolute inset-0 block">
                <RuneSurface
                  island="openchat-pending-share-chip"
                  props={{
                    nameText: file.name,
                    sizeText,
                    statusText,
                    failed: isFailed,
                    seat: PENDING_SHARE_CHIP_SEAT,
                  }}
                  className="h-[var(--pending-share-chip-seat)] w-full"
                />
              </span>
            </span>
            <button
              type="button"
              data-testid="pending-share-file-remove"
              onClick={() => onRemove(index)}
              aria-label={t("composer.sharedFileRemove", { name: file.name })}
              className="btn btn-ghost btn-xs px-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              ×
            </button>
          </li>
        )
      })}
    </ul>
  )
}
