/**
 * Pending files from a shared (POST share-target) handoff (#105), shown under
 * the landing composer. They are plain `File` objects held in memory: nothing
 * is uploaded and nothing is sent before the owner submits, and the first send
 * creates the chat and uploads them through the ordinary chat-file path.
 * Removing a chip drops the file; a failed upload at send time marks it.
 */
import { useI18n, useT } from "../i18n/provider"
import { formatChatFileSize } from "./files"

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

  return (
    <ul
      data-testid="pending-share-files"
      aria-label={t("composer.sharedFilesLabel")}
      className="flex flex-wrap gap-1.5 px-2 pb-2"
    >
      {files.map((file, index) => {
        const isFailed = failed.includes(file.name)
        // Files have no id; index is stable for this list's lifetime.
        return (
          <li
            key={`${index}:${file.name}`}
            data-testid="pending-share-file"
            data-status={isFailed ? "error" : "pending"}
            className={`badge gap-1.5 py-1 ${isFailed ? "badge-error" : "badge-ghost"}`}
          >
            <span
              data-testid="pending-share-file-name"
              className="max-w-48 truncate"
              title={file.name}
            >
              {file.name}
            </span>
            <span className="text-xs opacity-70">{formatChatFileSize(file.size, locale)}</span>
            <span className="text-xs">
              {isFailed ? t("composer.sharedFileFailed") : t("composer.sharedFilePending")}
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
