import type { PetCreate } from "@openchat/contracts"
import { petsApi } from "../api/pets"
import { ApiError } from "../api/transport"
import { artifactFilename, saveBlob } from "../artifacts/files"
import { isLocale, translate, type Locale } from "../i18n"

/**
 * Plain-TypeScript pet transfer for the Rune bridge (no React): the WASM side
 * only ever sends a locale (upload) or a pet id + display name (download) and
 * receives closed outcomes it can localize itself.
 *
 * Callers never supply a URL or an upload body. The file comes from the picker
 * below, the upload body/name are built here exactly like React's
 * `PetUpload`, and the download path is the fixed BFF sheet route. Server error
 * messages and codes never cross this boundary — only the mapped outcome.
 * One lock per instance is shared by upload and download (single-flight).
 */

/** Mirrors the BFF/React 8 MiB sheet cap; the BFF stays authoritative on upload. */
export const PET_SHEET_MAX_BYTES = 8 * 1024 * 1024
const NAME_MAX = 80
const PNG_NAME = /\.png$/i

export type PetUploadOutcome =
  | "done"
  | "cancelled"
  | "busy"
  | "invalid-type"
  | "too-large"
  | "invalid-sheet"
  | "limit"
  | "storage-full"
  | "failed"

export type PetDownloadOutcome = "done" | "error"

export interface PetDownloadSheetRequest {
  petID: string
  name: string
}

export interface PetTransferDependencies {
  /** Resolves with the picked file, or `null` when the picker is cancelled. */
  pickFile(): Promise<File | null>
  /** Mirrors `petsApi.uploadPet`; the returned record is ignored (callers refresh on `"done"`). */
  uploadPet(file: Blob, input: PetCreate): Promise<unknown>
  /** Fetches the fixed sheet path built here; never a caller-supplied URL. */
  fetchSheet(path: string): Promise<Response>
  saveBlob(blob: Blob, filename: string): void
}

export interface PetTransfer {
  petUpload(locale: Locale): Promise<PetUploadOutcome>
  petDownloadSheet(request: PetDownloadSheetRequest): Promise<PetDownloadOutcome>
}

/** Fixed BFF sheet route for one pet; the id stays a single encoded segment. */
function sheetPath(petID: string): string {
  return `/api/pets/${encodeURIComponent(petID)}/sheet`
}

/**
 * Whether the id is a `.`/`..` path segment, including percent-encoded dot
 * forms (`%2e`, `%2E%2E`, mixed, or double-encoded). Decoding a malformed id
 * keeps it a literal segment, so it is not a dot segment.
 */
function isDotSegment(petID: string): boolean {
  let decoded = petID.trim()
  for (let attempt = 0; attempt < 3; attempt++) {
    if (decoded === "." || decoded === "..") return true
    try {
      const next = decodeURIComponent(decoded).trim()
      if (next === decoded) break
      decoded = next
    } catch {
      break
    }
  }
  return decoded === "." || decoded === ".."
}

/** Fixed BFF codes map to closed outcomes; the raw server message never crosses. */
function uploadOutcome(cause: unknown): PetUploadOutcome {
  if (cause instanceof ApiError) {
    if (cause.code === "pet_limit") return "limit"
    if (cause.code === "pet_storage_full") return "storage-full"
    if (cause.code === "payload_too_large") return "too-large"
    if (cause.code === "invalid_request" || cause.code === "unsupported_media_type") {
      return "invalid-sheet"
    }
  }
  return "failed"
}

/** Browser PNG picker: a transient hidden input, removed as soon as it settles. */
function pickPngFile(): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null)
      return
    }
    const input = document.createElement("input")
    input.type = "file"
    input.accept = "image/png,.png"
    input.style.display = "none"
    let settled = false
    const finish = (file: File | null) => {
      if (settled) return
      settled = true
      input.removeEventListener("change", onChange)
      input.removeEventListener("cancel", onCancel)
      window.removeEventListener("focus", onFocus)
      input.remove()
      resolve(file)
    }
    const onChange = () => finish(input.files?.[0] ?? null)
    const onCancel = () => finish(null)
    // Browsers without a `cancel` event return focus when the picker closes.
    const onFocus = () => window.setTimeout(() => finish(input.files?.[0] ?? null), 300)
    input.addEventListener("change", onChange)
    input.addEventListener("cancel", onCancel)
    window.addEventListener("focus", onFocus)
    document.body.append(input)
    input.click()
  })
}

/**
 * Reads a sheet response to a capped PNG blob. Anything but an `ok` PNG within
 * the cap is rejected and the reader is cancelled instead of draining it.
 */
async function readSheet(response: Response): Promise<Blob | null> {
  if (!response || typeof response !== "object" || !response.body) return null
  const reader = response.body.getReader()
  const reject = async (): Promise<null> => {
    await reader.cancel().catch(() => undefined)
    return null
  }
  try {
    if (!response.ok) return await reject()
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()
    if (mime !== "image/png") return await reject()
    const declared = Number(response.headers.get("content-length"))
    if (Number.isFinite(declared) && declared > PET_SHEET_MAX_BYTES) return await reject()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > PET_SHEET_MAX_BYTES) return await reject()
      chunks.push(new Uint8Array(value))
    }
    if (total === 0) return null
    return new Blob(chunks, { type: "image/png" })
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

/** Creates the transfer used by one bridge host; injectable for tests. */
export function createPetTransfer(deps: Partial<PetTransferDependencies> = {}): PetTransfer {
  const pickFile = deps.pickFile ?? pickPngFile
  const uploadPet = deps.uploadPet ?? petsApi.uploadPet
  const fetchSheet =
    deps.fetchSheet ??
    ((path: string) =>
      fetch(path, { credentials: "same-origin", headers: { accept: "image/png" } }))
  const save = deps.saveBlob ?? saveBlob

  let busy = false
  return {
    async petUpload(locale) {
      if (busy) return "busy"
      busy = true
      try {
        let file: File | null
        try {
          file = await pickFile()
        } catch {
          return "failed"
        }
        if (!file) return "cancelled"
        if (
          typeof file.name !== "string" ||
          !PNG_NAME.test(file.name) ||
          file.type !== "image/png"
        ) {
          return "invalid-type"
        }
        if (typeof file.size !== "number" || !Number.isFinite(file.size) || file.size < 0) {
          return "invalid-type"
        }
        if (file.size > PET_SHEET_MAX_BYTES) return "too-large"
        const safeLocale = isLocale(locale) ? locale : "en"
        // Cap by code points (like artifacts/files), never splitting a surrogate pair.
        const derived = file.name.replace(PNG_NAME, "").trim()
        const name =
          [...derived].slice(0, NAME_MAX).join("") ||
          translate(safeLocale, "pets.upload.defaultName")
        try {
          await uploadPet(file, { name })
          return "done"
        } catch (cause) {
          return uploadOutcome(cause)
        }
      } finally {
        busy = false
      }
    },

    async petDownloadSheet(request) {
      if (busy) return "error"
      busy = true
      try {
        if (!request || typeof request !== "object") return "error"
        const { petID, name } = request as { petID: unknown; name: unknown }
        if (typeof petID !== "string" || !petID.trim() || isDotSegment(petID)) return "error"
        let response: Response
        try {
          response = await fetchSheet(sheetPath(petID))
        } catch {
          return "error"
        }
        const blob = await readSheet(response)
        if (!blob) return "error"
        save(blob, artifactFilename(typeof name === "string" ? name : "", "image/png"))
        return "done"
      } catch {
        return "error"
      } finally {
        busy = false
      }
    },
  }
}
