/**
 * File layer of the account store (#94).
 *
 * One 0600 JSON file in `ACCOUNT_STORE_DIR` (a BFF-only volume, never the
 * agent-shared chats tree).
 * Writes go to a temp file in the same directory and rename over the record,
 * so a crash cannot leave a half-written account list. Unlike the chat stores,
 * a corrupt or unreadable file is a hard error: starting empty would silently
 * bootstrap a fresh super-admin and reset every account's password and epoch.
 *
 * The store logic lives in `account-store.ts`; this module owns the record
 * shape, its validation and the owner-only modes.
 */
import { randomUUID } from "node:crypto"
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isValidEmail, normalizeEmail } from "./account-email"
import { corruptAccountStore } from "./account-store-error"
import { isBcryptHash } from "./env-auth"
import { isValidExternalId } from "./external-id"

export const ACCOUNT_STORE_FILE = "accounts.json"
export const ACCOUNT_STORE_VERSION = 1

const DIR_MODE = 0o700
const FILE_MODE = 0o600
const INVITE_HASH = /^[0-9a-f]{64}$/

export type AccountRole = "super-admin" | "admin" | "user"

export interface AccountUser {
  /** Opaque stable id (`u_<random>`); also the future Hans principal. */
  id: string
  /** Login identity: trimmed, lower-cased, unique. */
  email: string
  /**
   * Stable external identity (the hashed Authentik uid in header mode).
   * Optional because session/basic accounts have none. Unique when present;
   * it is the account key for the trusted gate, never a login name.
   */
  externalId?: string
  /** bcrypt digest only; the store never sees a plaintext password. */
  passwordHash: string
  role: AccountRole
  /** Set when an admin disabled the account; login must then fail closed. */
  disabledAt?: string
  /** Bumped on password change/disable; a stale session value no longer matches. */
  sessionEpoch: number
  createdAt: string
  updatedAt: string
}

export interface AccountInvite {
  /** sha256 hex of the base64url token; the token itself is never stored. */
  tokenHash: string
  role: "user"
  expiresAt: string
  createdBy: string
  usedAt?: string
  usedBy?: string
}

export interface PersistedAccountStore {
  version: typeof ACCOUNT_STORE_VERSION
  users: AccountUser[]
  invites: AccountInvite[]
}

export function emptyAccountState(): PersistedAccountStore {
  return { version: ACCOUNT_STORE_VERSION, users: [], invites: [] }
}

export function copyUser(value: AccountUser): AccountUser {
  return { ...value }
}

export function copyInvite(value: AccountInvite): AccountInvite {
  return { ...value }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value))
}

function isRole(value: unknown): value is AccountRole {
  return value === "super-admin" || value === "admin" || value === "user"
}

/**
 * The external identity is one printable, non-empty token (see
 * `external-id.ts`): no control bytes, no comma.
 */
function isUser(value: unknown): value is AccountUser {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<AccountUser>
  return (
    typeof row.id === "string" &&
    /^u_[A-Za-z0-9_-]{8,64}$/.test(row.id) &&
    typeof row.email === "string" &&
    row.email === normalizeEmail(row.email) &&
    isValidEmail(row.email) &&
    (row.externalId === undefined || isValidExternalId(row.externalId)) &&
    typeof row.passwordHash === "string" &&
    isBcryptHash(row.passwordHash) &&
    isRole(row.role) &&
    (row.disabledAt === undefined || isTimestamp(row.disabledAt)) &&
    Number.isSafeInteger(row.sessionEpoch) &&
    (row.sessionEpoch as number) >= 0 &&
    isTimestamp(row.createdAt) &&
    isTimestamp(row.updatedAt)
  )
}

function isInvite(value: unknown): value is AccountInvite {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<AccountInvite>
  // usedAt and usedBy are one fact: a half-used row is corruption, not a state
  // (a consumed invite must be attributable to exactly one account).
  const used = row.usedAt !== undefined || row.usedBy !== undefined
  return (
    typeof row.tokenHash === "string" &&
    INVITE_HASH.test(row.tokenHash) &&
    row.role === "user" &&
    isTimestamp(row.expiresAt) &&
    typeof row.createdBy === "string" &&
    (!used || (isTimestamp(row.usedAt) && typeof row.usedBy === "string")) &&
    (row.usedAt === undefined || isTimestamp(row.usedAt)) &&
    (row.usedBy === undefined || typeof row.usedBy === "string")
  )
}

/** Parses a file into a store state; any deviation is corruption, not a reset. */
function validate(parsed: unknown): PersistedAccountStore {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw corruptAccountStore("root is not an object")
  }
  const record = parsed as Partial<PersistedAccountStore>
  if (record.version !== ACCOUNT_STORE_VERSION) {
    throw corruptAccountStore(
      `unsupported schema version (expected ${ACCOUNT_STORE_VERSION})`,
    )
  }
  if (!Array.isArray(record.users) || !Array.isArray(record.invites)) {
    throw corruptAccountStore("users and invites must be arrays")
  }
  if (!record.users.every(isUser)) throw corruptAccountStore("a user row is malformed")
  if (!record.invites.every(isInvite)) throw corruptAccountStore("an invite row is malformed")
  const ids = new Set<string>()
  const emails = new Set<string>()
  const externalIds = new Set<string>()
  for (const user of record.users) {
    if (ids.has(user.id)) throw corruptAccountStore("duplicate user id")
    if (emails.has(user.email)) throw corruptAccountStore("duplicate user email")
    ids.add(user.id)
    emails.add(user.email)
    if (user.externalId !== undefined) {
      if (externalIds.has(user.externalId)) {
        throw corruptAccountStore("duplicate external identity")
      }
      externalIds.add(user.externalId)
    }
  }
  // A duplicated token hash would make one invite authenticate two rows.
  const tokenHashes = new Set<string>()
  for (const invite of record.invites) {
    if (tokenHashes.has(invite.tokenHash)) {
      throw corruptAccountStore("duplicate invite token hash")
    }
    tokenHashes.add(invite.tokenHash)
  }
  return {
    version: ACCOUNT_STORE_VERSION,
    users: record.users.map(copyUser),
    invites: record.invites.map(copyInvite),
  }
}

/**
 * Tightens an existing directory to owner-only. A missing directory is fine
 * (the first write creates it); anything that is not a real directory is a
 * corrupt store, never chmod'ed through.
 */
function restrictDirectory(dir: string): void {
  const stat = lstatSync(dir, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isDirectory()) {
    throw corruptAccountStore(`${dir} is not a directory`)
  }
  try {
    chmodSync(dir, DIR_MODE)
  } catch (error) {
    throw corruptAccountStore(
      `cannot restrict ${dir} to owner-only access ` +
        `(${(error as NodeJS.ErrnoException).code ?? "unknown"})`,
    )
  }
}

/**
 * Reads the store, or returns an empty one when the file does not exist yet.
 * The directory is tightened even then. Anything else that fails to read,
 * chmod or parse stops the boot instead of letting the bootstrap recreate the
 * admin.
 */
export function loadAccountState(dir: string): PersistedAccountStore {
  restrictDirectory(dir)
  const path = join(dir, ACCOUNT_STORE_FILE)
  // The type check comes before the read: a dangling symlink at the path
  // would otherwise read as ENOENT and let the bootstrap create a fresh
  // admin over it (#189). Only a truly absent entry is an empty store.
  const fileStat = lstatSync(path, { throwIfNoEntry: false })
  if (!fileStat) return emptyAccountState()
  if (!fileStat.isFile()) {
    throw corruptAccountStore(`${path} is not a regular file`)
  }
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (error) {
    throw corruptAccountStore(
      `cannot read ${path} (${(error as NodeJS.ErrnoException).code ?? "unknown"})`,
    )
  }
  // Owner-only is enforced on load too, not only on the next write: a file
  // restored from a backup or copied with a wide umask must not stay
  // world-readable for the lifetime of the process. A mode that cannot be
  // fixed stops the boot like any other unusable store.
  try {
    chmodSync(path, FILE_MODE)
  } catch (error) {
    throw corruptAccountStore(
      `cannot restrict ${ACCOUNT_STORE_FILE} to owner-only access ` +
        `(${(error as NodeJS.ErrnoException).code ?? "unknown"})`,
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw corruptAccountStore(`${path} is not valid JSON`)
  }
  return validate(parsed)
}

/** Atomically replaces the record; the caller updates its state after this. */
export function persistAccountState(dir: string, next: PersistedAccountStore): void {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE })
  const path = join(dir, ACCOUNT_STORE_FILE)
  const temporary = join(dir, `${ACCOUNT_STORE_FILE}.${process.pid}.${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: FILE_MODE })
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, path)
    // rename replaced whatever entry was there; verify before chmod so a
    // raced-in symlink is never followed.
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`${path} is not a regular file after write`)
    }
    chmodSync(path, FILE_MODE)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
