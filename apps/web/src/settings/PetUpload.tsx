import { useRef, useState } from "react"
import { ApiError } from "../api/transport"
import { PET_CAP, usePets } from "../companion/usePets"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"

/**
 * Mirrors the BFF's default 8 MiB sheet cap for a pre-check only. The BFF is
 * authoritative (a lower configured cap answers 413/409), which the catch
 * below renders inline.
 */
export const MAX_SHEET_BYTES = 8 * 1024 * 1024
const NAME_MAX = 80
const PNG_NAME = /\.png$/i

/**
 * Upload action of the pets page (#89 slice B): extension, MIME type and size
 * are checked before any request, the pet name derives from the file name,
 * and a refused upload never adds a row.
 */
export function PetUpload() {
  const t = useT()
  const { upload, pets } = usePets()
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const atCap = pets.length >= PET_CAP

  const pick = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    if (atCap) {
      setError(t("pets.upload.limitReached"))
      return
    }
    if (!PNG_NAME.test(file.name) || file.type !== "image/png") {
      setError(t("pets.upload.invalidType"))
      return
    }
    if (file.size > MAX_SHEET_BYTES) {
      setError(t("pets.upload.tooLarge"))
      return
    }
    const name = file.name.replace(PNG_NAME, "").trim().slice(0, NAME_MAX) || t("pets.upload.defaultName")
    setPending(true)
    try {
      await upload(file, { name })
    } catch (cause) {
      setError(uploadError(cause, t))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="pet-upload"
          disabled={pending || atCap}
          onClick={() => inputRef.current?.click()}
          className="btn btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {pending ? t("pets.upload.pending") : t("pets.upload.button")}
        </button>
        <span className="text-xs text-muted">
          {atCap ? t("pets.upload.limitReached") : t("pets.upload.hint")}
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,.png"
        data-testid="pet-upload-input"
        aria-label={t("pets.upload.button")}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Reset so picking the same file again still fires a change.
          event.target.value = ""
          void pick(file)
        }}
      />
      {error ? (
        <p role="alert" data-testid="pet-upload-error" className="text-sm text-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}

/** Fixed BFF codes map to localized copy; the raw server message never renders. */
function uploadError(cause: unknown, t: (key: MessageKey) => string): string {
  if (cause instanceof ApiError) {
    if (cause.code === "pet_limit") return t("pets.upload.limitReached")
    if (cause.code === "pet_storage_full") return t("pets.upload.storageFull")
    if (cause.code === "payload_too_large") return t("pets.upload.tooLarge")
    if (cause.code === "invalid_request") return t("pets.upload.invalidSheet")
    if (cause.code === "unsupported_media_type") return t("pets.upload.invalidSheet")
  }
  return t("pets.upload.failed")
}
