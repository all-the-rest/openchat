/**
 * One chip per pending/attached upload. The picker trigger and its add-menu
 * panel/sheet live in `AddMenu.tsx` (spec 15 MV-02), which owns the hidden
 * file input these chips' files arrive through.
 *
 * The strip itself is the Rune island `openchat-attachment-chips` (#165,
 * #261): this host keeps the upload state, the i18n catalogue and the `Intl`
 * size formatting, hands the island plain strings, and turns its remove
 * intent back into `onRemove`.
 */
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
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

/** The island's remove intent, or null for anything else it may bubble. */
function removeID(detail: unknown): number | null {
  if (typeof detail !== "object" || detail === null) return null
  const { action, id } = detail as { action?: unknown; id?: unknown }
  return action === "remove" && typeof id === "number" ? id : null
}

export function AttachmentChipList({ attachments, onRemove }: ChipListProps) {
  const t = useT()
  const { locale } = useI18n()
  // Touch keeps the old 44px remove target: the island sizes it from this.
  const coarsePointer = useMediaQuery("(pointer: coarse)")
  const items = attachments.map((item) => ({
    id: item.id,
    name: item.name,
    sizeText: formatChatFileSize(item.size, locale),
    status: item.status,
    // Only the line the current state shows; the island renders it verbatim.
    ...(item.status === "uploading"
      ? { uploadingText: t("composer.attachmentUploading") }
      : {}),
    ...(item.status === "error" ? { errorText: t(errorKey(item.errorCode)) } : {}),
    removeLabel: t("composer.attachmentRemove", { name: item.name }),
  }))

  return (
    <RuneSurface
      island="openchat-attachment-chips"
      props={{ label: t("composer.attachmentsLabel"), items, touch: coarsePointer }}
      onChange={(detail) => {
        const id = removeID(detail)
        if (id !== null) onRemove(id)
      }}
      // The canvas fills this seat: one chip row high (the island scrolls
      // sideways instead of wrapping), with the old `pb-2` as a margin. The
      // height is the chip's own (py 4*2 + the 24px remove target, 44 on
      // coarse pointers); a shorter seat clips the pill and its focus ring.
      className={coarsePointer ? "mb-2 h-[52px] w-full" : "mb-2 h-8 w-full"}
    />
  )
}
