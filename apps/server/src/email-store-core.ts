import { randomBytes } from "node:crypto"
import { chmod, mkdir, open, rename, unlink } from "node:fs/promises"
import { dirname } from "node:path"
import type {
  EmailAccountSummary,
  EmailAuthKind,
  EmailSenderPolicy,
  EmailServerSettings,
} from "@openchat/contracts"
import { EMAIL_SENDER_POLICY_DEFAULT } from "@openchat/contracts"

/**
 * Shared basics of the email store and the sidecar renderer (#161): the error
 * type, the stored record shape, the browser projection and one atomic file
 * write. Kept apart so `email-store.ts` (crypto) and `email-sidecar.ts`
 * (rendering) stay under the file-length budget without importing each other.
 */

export const EMAIL_ACCOUNT_ID = /^mail_[a-f0-9]{16}$/

export type EmailErrorCode = "invalid" | "unavailable" | "not_found" | "limit" | "publication_pending"

export class EmailError extends Error {
  readonly code: EmailErrorCode

  constructor(code: EmailErrorCode, message: string) {
    super(message)
    this.name = "EmailError"
    this.code = code
  }
}

/** Credentials of one mailbox; write-only across the API. */
export interface EmailAccountSecret {
  password?: string
  accessToken?: string
  refreshToken?: string
  clientId?: string
  clientSecret?: string
  tokenUrl?: string
  scope?: string
}

export interface StoredEmailAccount {
  id: string
  label: string
  address: string
  username: string
  imap: EmailServerSettings
  smtp: EmailServerSettings
  authKind: EmailAuthKind
  secret: EmailAccountSecret
  draftsFolder: string
  sentFolder: string
  allowDelete: boolean
  createdAt: string
  updatedAt: string
}

export interface StoredEmailSettings {
  version: 1
  /** Opaque canonical revision, absent only on legacy/empty records. */
  revision?: string
  accounts: StoredEmailAccount[]
  policy: EmailSenderPolicy
}

export function emptyEmailSettings(): StoredEmailSettings {
  return {
    version: 1,
    accounts: [],
    policy: { ...EMAIL_SENDER_POLICY_DEFAULT, recipientLists: {} },
  }
}

export function accountHasSecret(account: StoredEmailAccount): boolean {
  const secret = account.secret
  return Boolean(secret.password || secret.accessToken || secret.refreshToken)
}

/** The browser projection: the secret object never crosses. */
export function publicEmailAccount(account: StoredEmailAccount): EmailAccountSummary {
  return {
    id: account.id,
    label: account.label,
    address: account.address,
    username: account.username,
    imap: account.imap,
    smtp: account.smtp,
    authKind: account.authKind,
    draftsFolder: account.draftsFolder,
    sentFolder: account.sentFolder,
    allowDelete: account.allowDelete,
    hasSecret: accountHasSecret(account),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  }
}

export function newEmailAccountId(random = randomBytes(8)): string {
  return `mail_${random.toString("hex")}`
}

/**
 * Atomic 0600 write: a unique temp file in the target directory, fsync,
 * chmod, then rename. The open mode is subject to the umask, hence the
 * explicit chmods.
 */
export async function writeAtomicFile(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  try {
    const handle = await open(tmp, "wx", 0o600)
    try {
      await handle.writeFile(text, "utf8")
      await handle.sync()
    } finally {
      await handle.close()
    }
    await chmod(tmp, 0o600)
    await rename(tmp, file)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
  await open(dirname(file), "r").then(async (dir) => {
    try { await dir.sync() } finally { await dir.close() }
  }).catch(() => undefined)
}
