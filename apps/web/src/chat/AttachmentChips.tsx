/**
 * One chip per pending/attached upload. The picker trigger and its add-menu
 * panel/sheet live in `AddMenu.tsx` (spec 15 MV-02), which owns the hidden
 * file input these chips' files arrive through.
 */
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { formatChatFileSize } from "./files"
import type { Attachment } from "./useAttachments"

function errorKey(code: string | undefined): MessageKey {
  switch (code) {
    case "unsupported_media_type":
      return "composer.attachmentTypeError"
    case "payload_too_large":
      return "composer.attachmentTooLarge"
    case "quota_exceeded":
      return "composer.attachmentQuotaError"
    default:
      return "composer.attachmentFailed"
  }
}

interface ChipListProps {
  attachments: readonly Attachment[]
  onRemove(id: number): void
}

export function AttachmentChipList({ attachments, onRemove }: ChipListProps) {
  const t = useT()
  const { locale } = useI18n()

  return (
    <ul
      data-testid="attachment-list"
      aria-label={t("composer.attachmentsLabel")}
      className="flex flex-wrap gap-1.5 pb-2"
    >
      {attachments.map((item) => (
        <li
          key={item.id}
          data-testid="attachment-chip"
          data-status={item.status}
          aria-busy={item.status === "uploading"}
          className={`badge gap-1.5 py-1 ${
            item.status === "error" ? "badge-error" : "badge-ghost"
          }`}
        >
          <span data-testid="attachment-name" className="max-w-48 truncate" title={item.name}>
            {item.name}
          </span>
          <span data-testid="attachment-size" className="text-xs opacity-70">
            {formatChatFileSize(item.size, locale)}
          </span>
          {item.status === "uploading" ? (
            <span data-testid="attachment-uploading" className="text-xs">
              {t("composer.attachmentUploading")}
            </span>
          ) : null}
          {item.status === "ready" ? (
            <span data-testid="attachment-mode" className="text-xs opacity-70" title={t("composer.attachmentFileOnlyHint")}>
              {t("composer.attachmentFileOnly")}
            </span>
          ) : null}
          {item.status === "error" ? (
            <span data-testid="attachment-error" className="text-xs">
              {t(errorKey(item.errorCode))}
            </span>
          ) : null}
          <button
            type="button"
            data-testid="attachment-remove"
            onClick={() => onRemove(item.id)}
            aria-label={t("composer.attachmentRemove", { name: item.name })}
            className="btn btn-ghost btn-xs px-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
