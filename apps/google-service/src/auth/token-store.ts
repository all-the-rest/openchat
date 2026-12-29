import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { chmod, mkdir, open, readFile, rename, unlink } from "node:fs/promises"
import { dirname } from "node:path"
import type { OAuthClientKind } from "./oauth"
import { GOOGLE_MESSAGES, GoogleError } from "../errors"

/**
 * AES-256-GCM token store (#106).
 *
 * - One encrypted file (`0600`) holding the refresh token, the cached access
 *   token and expiry, granted scopes, the account label and the persisted
 *   `needsAuth` flag. Plaintext exists only in memory.
 * - Every write is atomic: a fresh `0600` temp file in the same directory,
 *   fsync, rename, then fsync of the directory. A crash leaves the old file
 *   or the new one, never a torn mix, and a failed write removes its temp.
 * - Single writer: `save`/`update`/`delete` are serialized on one in-process
 *   queue, and `update` does its read-modify-write inside that slot.
 * - A wrong key (or a tampered file) fails the GCM tag check and surfaces as
 *   one fixed error; structural damage is a different fixed error. Values are
 *   never echoed and never logged.
 */
export interface StoredTokens {
  refreshToken: string | null
  accessToken: string | null
  /** Epoch ms; `null` when no access token is cached. */
  accessExpiresAt: number | null
  /** Full or short granted scope names, normalized by the caller. */
  scopes: string[]
  account: string | null
  /** Persisted after `invalid_grant` (or a missing scope); cleared on reconnect. */
  needsAuth: boolean
  /**
   * OAuth client that minted the grant: absent (or `web`) for the browser
   * callback, `desktop` for a CLI import. Refreshes must use the same client.
   */
  client?: OAuthClientKind
  /** Exact OAuth client id for new grants; legacy records leave it absent. */
  oauthClientId?: string
  updatedAt: number
}

const ENVELOPE_VERSION = 1
const ALGORITHM = "aes-256-gcm"
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const FILE_MODE = 0o600
const AAD = Buffer.from("openchat-google-token-v1", "utf8")

function malformed(): GoogleError {
  return new GoogleError("unavailable", GOOGLE_MESSAGES.tokenStoreMalformed)
}

function requireNullableString(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== "string") throw malformed()
  return value
}

function parsePayload(text: string): StoredTokens {
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch {
    throw malformed()
  }
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null
  if (!record) throw malformed()
  const scopes = record.scopes
  if (
    typeof record.refreshToken !== "string" &&
    record.refreshToken !== null
  ) {
    throw malformed()
  }
  if (!Array.isArray(scopes) || scopes.some((scope) => typeof scope !== "string")) {
    throw malformed()
  }
  if (record.accessExpiresAt !== null && typeof record.accessExpiresAt !== "number") {
    throw malformed()
  }
  if (typeof record.needsAuth !== "boolean" || typeof record.updatedAt !== "number") {
    throw malformed()
  }
  if (
    record.client !== undefined &&
    record.client !== "web" &&
    record.client !== "desktop"
  ) {
    throw malformed()
  }
  if (record.oauthClientId !== undefined && (typeof record.oauthClientId !== "string" || record.oauthClientId.length === 0)) throw malformed()
  return {
    refreshToken: requireNullableString(record.refreshToken),
    accessToken: requireNullableString(record.accessToken),
    accessExpiresAt: record.accessExpiresAt,
    scopes: scopes as string[],
    account: requireNullableString(record.account),
    needsAuth: record.needsAuth,
    ...(record.client === "desktop" ? { client: "desktop" as const } : {}),
    ...(typeof record.oauthClientId === "string" ? { oauthClientId: record.oauthClientId } : {}),
    updatedAt: record.updatedAt,
  }
}

export interface TokenStoreOptions {
  file: string
  /** Exactly 32 bytes (see `loadGoogleEnv`). */
  key: Buffer
  now?: () => number
}

export class TokenStore {
  private readonly file: string
  private readonly key: Buffer
  private readonly now: () => number
  /** Tail of the write chain: one writer at a time. */
  private queue: Promise<unknown> = Promise.resolve()
  // In-process generation: only grant replacement/deletion advances it.
  // No work survives process restart, and all writers use this one store.
  private generation = 0

  constructor(options: TokenStoreOptions) {
    if (options.key.length !== KEY_BYTES) throw new Error("token key must be 32 bytes")
    this.file = options.file
    this.key = options.key
    this.now = options.now ?? (() => Date.now())
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    // Keep the chain alive after a failure: the next write still runs.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private encode(tokens: StoredTokens): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.key, iv)
    cipher.setAAD(AAD)
    const data = Buffer.concat([
      cipher.update(JSON.stringify(tokens), "utf8"),
      cipher.final(),
    ])
    return `${JSON.stringify({
      version: ENVELOPE_VERSION,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    })}\n`
  }

  private decode(text: string): StoredTokens {
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw malformed()
    }
    const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null
    if (!record || record.version !== ENVELOPE_VERSION) throw malformed()
    if (typeof record.iv !== "string" || typeof record.tag !== "string") throw malformed()
    if (typeof record.data !== "string" || record.data.length === 0) throw malformed()
    const iv = Buffer.from(record.iv, "base64")
    const tag = Buffer.from(record.tag, "base64")
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw malformed()
    let plaintext: Buffer
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv)
      decipher.setAAD(AAD)
      decipher.setAuthTag(tag)
      plaintext = Buffer.concat([
        decipher.update(Buffer.from(record.data, "base64")),
        decipher.final(),
      ])
    } catch {
      // GCM cannot distinguish a wrong key from tampered ciphertext; both
      // fail closed with one message that names the key variable only.
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.tokenStoreKey)
    }
    return parsePayload(plaintext.toString("utf8"))
  }

  async load(): Promise<StoredTokens | null> {
    let text: string
    try {
      text = await readFile(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
    return this.decode(text)
  }

  private async write(tokens: StoredTokens): Promise<void> {
    const directory = dirname(this.file)
    await mkdir(directory, { recursive: true, mode: 0o700 }).catch(() => {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    })
    const payload = this.encode(tokens)
    const tmp = `${this.file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
    try {
      const handle = await open(tmp, "wx", FILE_MODE)
      try {
        await handle.writeFile(payload, "utf8")
        await handle.sync()
      } finally {
        await handle.close()
      }
      // The open mode is subject to the umask; the store is 0600 regardless.
      await chmod(tmp, FILE_MODE)
      // The temp already has the intended mode; rename is the commit point.
      await rename(tmp, this.file)
    } catch (error) {
      await unlink(tmp).catch(() => undefined)
      if (error instanceof GoogleError) throw error
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
    // Best effort: make the rename durable without failing an already-written
    // store on file systems that refuse a directory fsync.
    await open(directory, "r")
      .then(async (handle) => {
        await handle.sync().catch(() => undefined)
        await handle.close()
      })
      .catch(() => undefined)
  }

  /** Serialized write. Values are encrypted before they touch the disk. */
  save(tokens: StoredTokens): Promise<void> {
    const stamped = { ...tokens, updatedAt: this.now() }
    return this.serialize(async () => {
      await this.write(stamped)
      this.generation++
    })
  }

  /**
   * Serialized read-modify-write: the mutator sees the freshest file and its
   * result is written before the next queued task runs. `null` from the
   * mutator means "no change".
   */
  update(
    mutate: (current: StoredTokens | null) => StoredTokens | null,
  ): Promise<StoredTokens | null> {
    return this.serialize(async () => {
      const current = await this.load()
      const next = mutate(current)
      if (next === null) return null
      const stamped = { ...next, updatedAt: this.now() }
      await this.write(stamped)
      this.generation++
      return stamped
    })
  }

  /** Capture the current grant and generation in the write queue. */
  snapshot(): Promise<{ tokens: StoredTokens | null; generation: number }> {
    return this.serialize(async () => ({ tokens: await this.load(), generation: this.generation }))
  }

  /** Mint/claim a pending Desktop authorization in the same writer queue as
   * grant replacement and disconnect. No OAuth/network work inside this slot.
   */
  withCurrentGeneration<T>(task: (generation: number) => Promise<T>): Promise<T> {
    return this.serialize(() => task(this.generation))
  }

  /** Refresh/reauth writes apply only to the same still-current grant. */
  updateCurrent(
    generation: number,
    mutate: (current: StoredTokens) => StoredTokens,
  ): Promise<StoredTokens | null> {
    return this.serialize(async () => {
      if (this.generation !== generation) return null
      const current = await this.load()
      if (current === null) return null
      const stamped = { ...mutate(current), updatedAt: this.now() }
      await this.write(stamped)
      return stamped
    })
  }

  /** A completed authorization may replace only the generation it began with. */
  replaceCurrent(generation: number, tokens: StoredTokens): Promise<StoredTokens | null> {
    return this.serialize(async () => {
      if (this.generation !== generation) return null
      const stamped = { ...tokens, updatedAt: this.now() }
      await this.write(stamped)
      this.generation++
      return stamped
    })
  }

  private async remove(): Promise<void> {
    await unlink(this.file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    })
    this.generation++
  }

  /** Serialized removal; even an already absent grant invalidates pending work. */
  delete(): Promise<void> {
    return this.serialize(() => this.remove())
  }

  /** Delete locally first, then hold the writer slot through remote revocation.
   * New login snapshots wait until revocation completes; older work is stale.
   */
  disconnect(revoke: (tokens: StoredTokens | null) => Promise<void>): Promise<void> {
    return this.serialize(async () => {
      const current = await this.load()
      await this.remove()
      await revoke(current)
    })
  }
}
