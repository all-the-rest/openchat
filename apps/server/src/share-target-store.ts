/**
 * One-time stash for the POST share-target leg (#105).
 *
 * The OS share sheet posts files without our session, so the BFF holds them
 * briefly and hands them to the first authenticated claim of an unguessable
 * token; the landing page then offers them as pending attachments. The stash
 * is in-memory only: a restart drops pending shares (the claim answers the
 * same honest 404), and every entry expires after `ttlMs`. Caps bound what an
 * unauthenticated client can pin: files and bytes per share, plus entries and
 * total bytes across shares (oldest evicted first). Expired entries are pruned
 * lazily on every operation - there is no timer holding the process open, and
 * the entry cap already bounds what a quiet expiry can leave behind.
 */
import { randomBytes } from "node:crypto"
import { CHAT_FILE_MAX_BYTES } from "@openchat/contracts"

/** The manifest share-target action; the ingest POST and the SPA GET route. */
export const SHARE_TARGET_PATH = "/share"

/** Per-file cap: the FR-26 attachment limit the chat-file upload enforces. */
export const SHARE_TARGET_FILE_MAX_BYTES = CHAT_FILE_MAX_BYTES
/** Total file bytes one share may carry; same FR-26 bound, whole share. */
export const SHARE_TARGET_TOTAL_MAX_BYTES = CHAT_FILE_MAX_BYTES
/** Files one share may carry. */
export const SHARE_TARGET_MAX_FILES = 10
/** How long a stash survives before the claim answers 404. */
export const SHARE_TARGET_STASH_TTL_MS = 10 * 60 * 1000
/** Shares kept at once; oldest is evicted first. */
export const SHARE_TARGET_STASH_MAX_ENTRIES = 4
/** Resident bytes across all stashes; oldest entries are evicted to fit. */
export const SHARE_TARGET_STASH_MAX_BYTES = 4 * SHARE_TARGET_TOTAL_MAX_BYTES
/**
 * Request-body cap for the multipart POST: the whole file budget plus room
 * for the multipart envelope and the text fields. The node adapter and the
 * route's declared-length check enforce it before parsing.
 */
export const SHARE_TARGET_BODY_MAX_BYTES = SHARE_TARGET_TOTAL_MAX_BYTES + 2 * 1024 * 1024

export type ShareTargetFailure = "too-many-files" | "file-too-large" | "share-too-large"

export class ShareTargetError extends Error {
  readonly code: ShareTargetFailure

  constructor(code: ShareTargetFailure) {
    super(`The shared files were rejected: ${code}`)
    this.name = "ShareTargetError"
    this.code = code
  }
}

export interface StashedShareFile {
  name: string
  /** Plain ArrayBuffer-backed bytes, so they can become a `File` again. */
  bytes: Uint8Array<ArrayBuffer>
}

export interface StashedShare {
  title: string
  text: string
  url: string
  files: StashedShareFile[]
  createdAt: number
  expiresAt: number
}

export interface StashInput {
  title: string
  text: string
  url: string
  files: readonly StashedShareFile[]
}

export interface StashReceipt {
  token: string
  expiresAt: number
}

export interface ShareTargetStore {
  /** Holds one share; throws `ShareTargetError` above a cap. */
  stash(input: StashInput): StashReceipt
  /** Hands the share out once and deletes it; expired/unknown is undefined. */
  claim(token: string): StashedShare | undefined
  /** Resident entries and bytes, expiry pruned - for tests and diagnostics. */
  usage(): { entries: number; bytes: number }
}

export interface ShareTargetStoreOptions {
  now?: () => number
  ttlMs?: number
  maxEntries?: number
  maxTotalBytes?: number
  maxFiles?: number
  fileMaxBytes?: number
  shareMaxBytes?: number
}

function fileBytes(files: readonly StashedShareFile[]): number {
  return files.reduce((sum, file) => sum + file.bytes.byteLength, 0)
}

/**
 * Bounded, expiry-checked, one-time stash. Every mutation runs synchronously,
 * so two concurrent claims of one token cannot both win.
 */
export function createShareTargetStore(options: ShareTargetStoreOptions = {}): ShareTargetStore {
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? SHARE_TARGET_STASH_TTL_MS
  const maxEntries = options.maxEntries ?? SHARE_TARGET_STASH_MAX_ENTRIES
  const maxTotalBytes = options.maxTotalBytes ?? SHARE_TARGET_STASH_MAX_BYTES
  const maxFiles = options.maxFiles ?? SHARE_TARGET_MAX_FILES
  const fileMaxBytes = options.fileMaxBytes ?? SHARE_TARGET_FILE_MAX_BYTES
  const shareMaxBytes = options.shareMaxBytes ?? SHARE_TARGET_TOTAL_MAX_BYTES
  /** Insertion order is age order: every stash gets a fresh token. */
  const entries = new Map<string, StashedShare>()

  function prune(at: number): void {
    for (const [token, entry] of entries) {
      if (entry.expiresAt > at) continue
      entries.delete(token)
    }
  }

  function residentBytes(): number {
    let total = 0
    for (const entry of entries.values()) total += fileBytes(entry.files)
    return total
  }

  return {
    stash(input) {
      const at = now()
      if (input.files.length > maxFiles) throw new ShareTargetError("too-many-files")
      if (input.files.some((file) => file.bytes.byteLength > fileMaxBytes)) {
        throw new ShareTargetError("file-too-large")
      }
      const bytes = fileBytes(input.files)
      if (bytes > shareMaxBytes || bytes > maxTotalBytes) {
        throw new ShareTargetError("share-too-large")
      }

      prune(at)
      while (
        entries.size > 0 &&
        (entries.size >= maxEntries || residentBytes() + bytes > maxTotalBytes)
      ) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        entries.delete(oldest)
      }

      let token = randomBytes(32).toString("base64url")
      while (entries.has(token)) token = randomBytes(32).toString("base64url")
      const expiresAt = at + ttlMs
      entries.set(token, {
        title: input.title,
        text: input.text,
        url: input.url,
        files: input.files.map((file) => ({ name: file.name, bytes: file.bytes })),
        createdAt: at,
        expiresAt,
      })
      return { token, expiresAt }
    },

    claim(token) {
      const entry = entries.get(token)
      if (!entry) return undefined
      entries.delete(token)
      return entry.expiresAt > now() ? entry : undefined
    },

    usage() {
      prune(now())
      return { entries: entries.size, bytes: residentBytes() }
    },
  }
}
