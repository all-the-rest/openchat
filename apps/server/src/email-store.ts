import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { EmailServerSettings } from "@openchat/contracts"
import { emailSenderPolicySchema, isSafeTokenUrl } from "@openchat/contracts"
import { ownerStoreDir } from "./owner-stores"
import {
  EmailError,
  emptyEmailSettings,
  writeAtomicFile,
  type EmailAccountSecret,
  type StoredEmailAccount,
  type StoredEmailSettings,
} from "./email-store-core"

export * from "./email-store-core"

/**
 * Encrypted per-user mailbox store (#161).
 *
 * - One AES-256-GCM file per principal (`0600`, atomic rename), holding the
 *   mailbox endpoints, the sender policy and the credential values.
 *   Plaintext exists only in memory.
 * - The sidecar never reads this file: `email-sidecar.ts` renders the
 *   upstream config (env-var names only) and matching secret values into
 *   one atomic publication envelope.
 * - Every write is serialized and atomic; a corrupt file or a wrong key is
 *   one fixed error, never a reset and never a value in the message.
 */

const ENVELOPE_VERSION = 1
const ALGORITHM = "aes-256-gcm"
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

/**
 * GCM associated data binds a ciphertext to its principal: a store file
 * copied to another principal's path fails authentication instead of
 * decrypting there.
 */
function associatedData(principal: string): Buffer {
  return Buffer.from(`openchat-email-store-v1:${principal}`, "utf8")
}

function malformed(): EmailError {
  return new EmailError("unavailable", "The email store is malformed")
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function server(value: unknown): EmailServerSettings {
  if (!isRecord(value)) throw malformed()
  const { host, port, secure } = value
  if (typeof host !== "string" || host.length === 0 || host.length > 253) throw malformed()
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw malformed()
  }
  if (typeof secure !== "boolean") throw malformed()
  return { host, port, secure }
}

function secret(value: unknown): EmailAccountSecret {
  if (value === undefined) return {}
  if (!isRecord(value)) throw malformed()
  const result: EmailAccountSecret = {}
  for (const key of [
    "password",
    "accessToken",
    "refreshToken",
    "clientId",
    "clientSecret",
    "tokenUrl",
    "scope",
  ] as const) {
    const entry = value[key]
    if (entry === undefined) continue
    if (typeof entry !== "string" || entry.length === 0) throw malformed()
    // Defense in depth: the create schema already refused userinfo, but this
    // value is rendered into the non-secret sidecar config.
    if (key === "tokenUrl" && !isSafeTokenUrl(entry)) throw malformed()
    result[key] = entry
  }
  return result
}

function parseAccount(value: unknown): StoredEmailAccount {
  if (!isRecord(value)) throw malformed()
  const { id, label, address, username, authKind, draftsFolder, sentFolder, allowDelete } = value
  if (typeof id !== "string" || !/^mail_[a-f0-9]{16}$/.test(id)) throw malformed()
  if (typeof label !== "string" || label.length === 0 || label.length > 64) throw malformed()
  if (typeof address !== "string" || address.length === 0 || address.length > 320) {
    throw malformed()
  }
  if (typeof username !== "string" || username.length === 0 || username.length > 320) {
    throw malformed()
  }
  if (authKind !== "password" && authKind !== "oauth2") throw malformed()
  if (typeof draftsFolder !== "string" || typeof sentFolder !== "string") throw malformed()
  if (typeof allowDelete !== "boolean") throw malformed()
  if (typeof value.createdAt !== "string" || typeof value.updatedAt !== "string") {
    throw malformed()
  }
  return {
    id,
    label,
    address,
    username,
    imap: server(value.imap),
    smtp: server(value.smtp),
    authKind,
    secret: secret(value.secret),
    draftsFolder,
    sentFolder,
    allowDelete,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  }
}

function parseSettings(value: unknown): StoredEmailSettings {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.accounts)) {
    throw malformed()
  }
  const policy = emailSenderPolicySchema.safeParse(value.policy)
  if (!policy.success) throw malformed()
  const accounts = value.accounts.map(parseAccount)
  if (new Set(accounts.map((account) => account.id)).size !== accounts.length) throw malformed()
  if (value.revision !== undefined && (typeof value.revision !== "string" || !/^[a-f0-9]{32}$/.test(value.revision))) throw malformed()
  return { version: 1, accounts, policy: policy.data, ...(typeof value.revision === "string" ? { revision: value.revision } : {}) }
}

export type EmailPublisher = (record: StoredEmailSettings) => Promise<void>

export interface EmailStoreOptions {
  /** BFF-only root; each principal gets `owners/<sha256>/`. */
  dir: string
  /** Exactly 32 bytes (validated from `EMAIL_SECRET_KEY`). */
  key: Buffer
  now?: () => number
}

export class EmailStore {
  private readonly dir: string
  private readonly key: Buffer
  private readonly now: () => number
  private queue: Promise<unknown> = Promise.resolve()

  constructor(options: EmailStoreOptions) {
    if (options.key.length !== KEY_BYTES) throw new Error("email key must be 32 bytes")
    this.dir = options.dir
    this.key = options.key
    this.now = options.now ?? (() => Date.now())
  }

  /** One principal's encrypted file; the id itself is never a path segment. */
  fileFor(principal: string): string {
    return join(ownerStoreDir(this.dir, principal), "mailboxes.json")
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private encode(principal: string, record: StoredEmailSettings): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.key, iv)
    cipher.setAAD(associatedData(principal))
    const data = Buffer.concat([cipher.update(JSON.stringify(record), "utf8"), cipher.final()])
    return `${JSON.stringify({
      version: ENVELOPE_VERSION,
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    })}\n`
  }

  private decode(principal: string, text: string): StoredEmailSettings {
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw malformed()
    }
    if (!isRecord(raw) || raw.version !== ENVELOPE_VERSION) throw malformed()
    if (typeof raw.iv !== "string" || typeof raw.tag !== "string" || typeof raw.data !== "string") {
      throw malformed()
    }
    const iv = Buffer.from(raw.iv, "base64")
    const tag = Buffer.from(raw.tag, "base64")
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || raw.data.length === 0) {
      throw malformed()
    }
    let plaintext: Buffer
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv)
      decipher.setAAD(associatedData(principal))
      decipher.setAuthTag(tag)
      plaintext = Buffer.concat([decipher.update(Buffer.from(raw.data, "base64")), decipher.final()])
    } catch {
      // A wrong key and tampered ciphertext are indistinguishable under GCM;
      // both fail closed with a message that names no value.
      throw new EmailError("unavailable", "The email store key does not match the stored data")
    }
    return parseSettings(JSON.parse(plaintext.toString("utf8")) as unknown)
  }

  async load(principal: string): Promise<StoredEmailSettings> {
    let text: string
    try {
      text = await readFile(this.fileFor(principal), "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyEmailSettings()
      throw new EmailError("unavailable", "The email store is unavailable")
    }
    return this.decode(principal, text)
  }

  private async write(principal: string, record: StoredEmailSettings): Promise<void> {
    try {
      await writeAtomicFile(this.fileFor(principal), this.encode(principal, record))
    } catch {
      throw new EmailError("unavailable", "The email store could not be written")
    }
  }

  /** Canonical mutation and publication share the same writer slot. A failed
   * publication leaves the encrypted revision durable and visibly pending.
   */
  update(
    principal: string,
    mutate: (current: StoredEmailSettings) => StoredEmailSettings,
    publish?: EmailPublisher,
  ): Promise<StoredEmailSettings> {
    return this.serialize(async () => {
      const current = await this.load(principal)
      const next = { ...mutate(current), revision: randomBytes(16).toString("hex") }
      await this.write(principal, next)
      if (publish !== undefined) {
        try {
          await publish(next)
        } catch {
          throw new EmailError("publication_pending", "Email settings saved; publication is pending")
        }
      }
      return next
    })
  }

  /** Boot/read reconciliation always publishes the latest canonical owner
   * revision inside the writer queue; legacy records get a stable revision.
   */
  reconcile(
    principal: string,
    publish: EmailPublisher,
  ): Promise<{ record: StoredEmailSettings; published: boolean }> {
    return this.serialize(async () => {
      let record = await this.load(principal)
      if (record.revision === undefined) {
        record = { ...record, revision: randomBytes(16).toString("hex") }
        await this.write(principal, record)
      }
      try {
        await publish(record)
        return { record, published: true }
      } catch {
        return { record, published: false }
      }
    })
  }

  /** Stamps an update; the caller owns field merging and validation. */
  stamp(): string {
    return new Date(this.now()).toISOString()
  }
}
