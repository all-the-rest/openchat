/**
 * Chat share links (#58).
 *
 * One JSON file beside the chat data holds every minted link. Only the
 * sha256 of the token is stored - the URL is shown once to the owner - so a
 * leaked store file cannot be replayed as a link. Loading fails closed on an
 * unreadable file: the store never overwrites records it could not read.
 */
import { createHash, randomBytes } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

export const SHARE_FILE_NAME = "shares.json"
export const SHARE_VERSION = 1
/** Seven days by default; the UI offers this one TTL. */
export const SHARE_DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Records kept; expired and revoked entries are pruned first. */
export const SHARE_MAX_RECORDS = 500

export interface ShareRecord {
  id: string
  sessionID: string
  /** Principal that minted the link; the public read runs as this user. */
  owner: string
  /** sha256 hex of the bearer token. */
  tokenHash: string
  /** Snapshot of the chat title at mint time. */
  title: string
  createdAt: number
  expiresAt: number
  revokedAt: number | null
}

export class ShareStoreError extends Error {
  readonly code: "unreadable" | "invalid"

  constructor(code: "unreadable" | "invalid", message: string) {
    super(message)
    this.name = "ShareStoreError"
    this.code = code
  }
}

interface ShareFile {
  version: number
  shares: ShareRecord[]
}

export interface MintInput {
  sessionID: string
  owner: string
  title: string
  ttlMs?: number
  now?: number
}

export interface ShareStore {
  /** Rotates: an active link of the chat is revoked first. */
  mint(input: MintInput): Promise<{ record: ShareRecord; token: string }>
  byToken(token: string): Promise<ShareRecord | undefined>
  byId(id: string): Promise<ShareRecord | undefined>
  activeForSession(sessionID: string): Promise<ShareRecord | undefined>
  revoke(id: string): Promise<ShareRecord | undefined>
  revokeSession(sessionID: string): Promise<void>
  clear(): Promise<void>
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isShareRecord(value: unknown): value is ShareRecord {
  if (!isRecord(value)) return false
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.sessionID === "string" &&
    value.sessionID.length > 0 &&
    typeof value.owner === "string" &&
    value.owner.length > 0 &&
    typeof value.tokenHash === "string" &&
    /^[0-9a-f]{64}$/.test(value.tokenHash) &&
    typeof value.title === "string" &&
    typeof value.createdAt === "number" &&
    Number.isFinite(value.createdAt) &&
    typeof value.expiresAt === "number" &&
    Number.isFinite(value.expiresAt) &&
    (value.revokedAt === null ||
      (typeof value.revokedAt === "number" && Number.isFinite(value.revokedAt)))
  )
}

export function isActive(record: ShareRecord, now = Date.now()): boolean {
  return record.revokedAt === null && record.expiresAt > now
}

export interface ShareStoreOptions {
  /** Directory holding `shares.json`; created on the first write. */
  dir: string
  now?: () => number
}

/**
 * Fallback for callers that do not inject a store (tests, basic mode): the
 * legacy location beside the chat data. Production passes the BFF-only
 * account volume instead (#189).
 */
export function defaultShareStore(workspaceDir: string): ShareStore {
  return createShareStore({ dir: join(workspaceDir, "chats", ".shares") })
}

/**
 * File-backed store with one in-memory copy. Every mutation is serialized
 * behind the previous one, so two concurrent mints cannot lose a record.
 */
export function createShareStore(options: ShareStoreOptions): ShareStore {
  const path = join(options.dir, SHARE_FILE_NAME)
  const now = options.now ?? Date.now
  let loaded: ShareRecord[] | null = null
  let loading: Promise<ShareRecord[]> | null = null
  let pending: Promise<unknown> = Promise.resolve()

  async function read(): Promise<ShareRecord[]> {
    let raw: string
    try {
      raw = await readFile(path, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
      throw new ShareStoreError("unreadable", "The share store could not be read")
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw new ShareStoreError("invalid", "The share store is not valid JSON")
    }
    if (!isRecord(parsed) || parsed.version !== SHARE_VERSION || !Array.isArray(parsed.shares)) {
      throw new ShareStoreError("invalid", "The share store has an unknown shape")
    }
    return parsed.shares.filter(isShareRecord)
  }

  async function load(): Promise<ShareRecord[]> {
    if (loaded) return loaded
    loading ??= read()
      .then((records) => (loaded = records))
      .finally(() => {
        loading = null
      })
    return loading
  }

  /** Drops expired/revoked rows first, then the oldest, above the cap. */
  function prune(records: ShareRecord[]): ShareRecord[] {
    if (records.length <= SHARE_MAX_RECORDS) return records
    const current = now()
    const kept = records.filter((record) => isActive(record, current))
    if (kept.length >= SHARE_MAX_RECORDS) {
      return kept.slice(kept.length - SHARE_MAX_RECORDS)
    }
    const inactive = records.filter((record) => !isActive(record, current))
    const room = SHARE_MAX_RECORDS - kept.length
    return [...inactive.slice(inactive.length - room), ...kept]
  }

  async function write(records: ShareRecord[]): Promise<void> {
    const pruned = prune(records)
    await mkdir(dirname(path), { recursive: true })
    const file: ShareFile = { version: SHARE_VERSION, shares: pruned }
    const temporary = `${path}.tmp`
    await writeFile(temporary, `${JSON.stringify(file)}\n`, { mode: 0o600 })
    await rename(temporary, path)
    loaded = pruned
  }

  /** Runs one mutation after every earlier write finished. */
  function mutate<T>(fn: (records: ShareRecord[]) => { next: ShareRecord[]; result: T }): Promise<T> {
    const run = pending.then(async () => {
      const records = await load()
      const { next, result } = fn([...records])
      if (next !== records) await write(next)
      return result
    })
    pending = run.catch(() => undefined)
    return run
  }

  return {
    mint(input) {
      return mutate((records) => {
        const at = input.now ?? now()
        const token = randomBytes(32).toString("base64url")
        const record: ShareRecord = {
          id: randomBytes(16).toString("base64url"),
          sessionID: input.sessionID,
          owner: input.owner,
          tokenHash: tokenHash(token),
          title: input.title,
          createdAt: at,
          expiresAt: at + (input.ttlMs ?? SHARE_DEFAULT_TTL_MS),
          revokedAt: null,
        }
        // One active link per chat: minting again rotates it.
        const next = records
          .map((existing) =>
            existing.sessionID === input.sessionID && isActive(existing, at)
              ? { ...existing, revokedAt: at }
              : existing,
          )
          .concat(record)
        return { next, result: { record, token } }
      })
    },

    async byToken(token) {
      if (token.length === 0) return undefined
      const hash = tokenHash(token)
      const records = await load()
      return records.find((record) => record.tokenHash === hash)
    },

    async byId(id) {
      const records = await load()
      return records.find((record) => record.id === id)
    },

    async activeForSession(sessionID) {
      const records = await load()
      const current = now()
      return records.find(
        (record) => record.sessionID === sessionID && isActive(record, current),
      )
    },

    revoke(id) {
      return mutate((records) => {
        const at = now()
        let result: ShareRecord | undefined
        const next = records.map((record) => {
          if (record.id !== id) return record
          result = record.revokedAt === null ? { ...record, revokedAt: at } : record
          return result
        })
        return { next: result?.revokedAt === at ? next : records, result }
      })
    },

    revokeSession(sessionID) {
      return mutate((records) => {
        const at = now()
        let changed = false
        const next = records.map((record) => {
          if (record.sessionID !== sessionID || !isActive(record, at)) return record
          changed = true
          return { ...record, revokedAt: at }
        })
        return { next: changed ? next : records, result: undefined }
      })
    },

    clear() {
      return mutate((records) => ({
        next: records.length > 0 ? [] : records,
        result: undefined,
      }))
    },
  }
}
