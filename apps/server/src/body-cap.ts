import { CHAT_FILE_BODY_CEILING_BYTES } from "@openchat/contracts"
import { INTERNAL_ARTIFACTS_PATH } from "./artifacts-internal"
import { isChatFilesUploadPath } from "./chat-files-paths"
import { INTERNAL_DOCUMENTS_PATH, DOCUMENTS_BODY_MAX_BYTES } from "./documents-internal"
import { ARTIFACT_BODY_MAX_BYTES, MAX_BODY_BYTES } from "./limits"
import { PET_SHEET_BYTES_CEILING } from "./env-pets"
import { INTERNAL_MEMORY_PATH, MEMORY_BODY_MAX_BYTES } from "./memory-route"
import { isPetsUploadPath } from "./pets-paths"
import { SHARE_TARGET_BODY_MAX_BYTES, SHARE_TARGET_PATH } from "./share-target-store"

/**
 * Body caps for the buffered half of the node adapter, in one place so a new
 * internal route cannot silently fall back to the generic 128 KiB cap. Every
 * internal path here authenticates in its own handler, after the body has
 * been buffered; the cap is the only pre-auth size boundary it has.
 */
export function bodyCapForPath(pathname: string): number {
  if (isChatFilesUploadPath(pathname)) return CHAT_FILE_BODY_CEILING_BYTES
  if (pathname === INTERNAL_ARTIFACTS_PATH) return ARTIFACT_BODY_MAX_BYTES
  if (pathname === INTERNAL_MEMORY_PATH) return MEMORY_BODY_MAX_BYTES
  if (pathname === INTERNAL_DOCUMENTS_PATH) return DOCUMENTS_BODY_MAX_BYTES
  // Raw pet uploads bypass the JSON ceiling; the route enforces the configured
  // (lower) sheet cap, this is only the largest cap an env value can allow.
  if (isPetsUploadPath(pathname)) return PET_SHEET_BYTES_CEILING
  // The public POST share-target ingest carries multipart files; the route
  // enforces the per-file/share caps after parsing, this bounds the buffer.
  if (pathname === SHARE_TARGET_PATH) return SHARE_TARGET_BODY_MAX_BYTES
  return MAX_BODY_BYTES
}
