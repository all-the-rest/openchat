/**
 * BFF-owned account and invite store (#94, slice A).
 *
 * One 0600 JSON file beside the other workspace stores (`chats/.accounts`).
 * Writes go to a temp file in the same directory and rename over the record,
 * so a crash cannot leave a half-written account list. Unlike the chat stores,
 * a corrupt or unreadable file is a hard error: starting empty would silently
 * bootstrap a fresh super-admin and reset every account's password and epoch.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto"
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { compare } from "bcryptjs"
import { isValidEmail, normalizeEmail } from "./account-email"
import { isBcryptHash } from "./env-auth"

export const ACCOUNT_DIR_NAME = ".accounts"
export const ACCOUNT_STORE_FILE = "accounts.json"
export const ACCOUNT_STORE_VERSION = 1
/** Owner decision: invites expire after 7 days unless a caller says otherwise. */
export const DEFAULT_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60
/** 32 random bytes, base64url: 43 characters, the token is shown once. */
export const INVITE_TOKEN_BYTES = 32

const DIR_MODE = 0o700
const FILE_MODE = 0o600
const INVITE_HASH = /^[0-9a-f]{64}$/

export type AccountRole = "super-admin" | "user"

export interface AccountUser {
  /** Opaque stable id (`u_<random>`); also the future Hans principal. */
  id: string
  /** Login identity: trimmed, lower-cased, unique. */
  email: string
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

interface Persisted {
  version: typeof ACCOUNT_STORE_VERSION
  users: AccountUser[]
  invites: AccountInvite[]
}

export type AccountStoreErrorCode =
  | "account_store_corrupt"
  | "email_taken"
  | "invalid_email"
  | "invalid_password_hash"
  | "invite_invalid"
  | "invite_expired"
  | "invite_used"

export class AccountStoreError extends Error {
  readonly code: AccountStoreErrorCode

  constructor(code: AccountStoreErrorCode, message: string) {
    super(message)
    this.name = "AccountStoreError"
    this.code = code
  }
}

function corrupt(reason: string): AccountStoreError {
  return new AccountStoreError("account_store_corrupt", `account store is unusable: ${reason}`)
}

function empty(): Persisted {
  return { version: ACCOUNT_STORE_VERSION, users: [], invites: [] }
}

function copyUser(value: AccountUser): AccountUser {
  return { ...value }
}

function copyInvite(value: AccountInvite): AccountInvite {
  return { ...value }
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value))
}

function isRole(value: unknown): value is AccountRole {
  return value === "super-admin" || value === "user"
}

function isUser(value: unknown): value is AccountUser {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<AccountUser>
  return (
    typeof row.id === "string" &&
    /^u_[A-Za-z0-9_-]{8,64}$/.test(row.id) &&
    typeof row.email === "string" &&
    row.email === normalizeEmail(row.email) &&
    isValidEmail(row.email) &&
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
  return (
    typeof row.tokenHash === "string" &&
    INVITE_HASH.test(row.tokenHash) &&
    row.role === "user" &&
    isTimestamp(row.expiresAt) &&
    typeof row.createdBy === "string" &&
    (row.usedAt === undefined || isTimestamp(row.usedAt)) &&
    (row.usedBy === undefined || typeof row.usedBy === "string")
  )
}

/** Parses a file into a store state; any deviation is corruption, not a reset. */
function validate(parsed: unknown): Persisted {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw corrupt("root is not an object")
  }
  const record = parsed as Partial<Persisted>
  if (record.version !== ACCOUNT_STORE_VERSION) {
    throw corrupt(`unsupported schema version (expected ${ACCOUNT_STORE_VERSION})`)
  }
  if (!Array.isArray(record.users) || !Array.isArray(record.invites)) {
    throw corrupt("users and invites must be arrays")
  }
  if (!record.users.every(isUser)) throw corrupt("a user row is malformed")
  if (!record.invites.every(isInvite)) throw corrupt("an invite row is malformed")
  const ids = new Set<string>()
  const emails = new Set<string>()
  for (const user of record.users) {
    if (ids.has(user.id)) throw corrupt("duplicate user id")
    if (emails.has(user.email)) throw corrupt("duplicate user email")
    ids.add(user.id)
    emails.add(user.email)
  }
  return {
    version: ACCOUNT_STORE_VERSION,
    users: record.users.map(copyUser),
    invites: record.invites.map(copyInvite),
  }
}

export interface AccountStoreOptions {
  /** The `.accounts` directory; tests point this at a temporary directory. */
  dir: string
  now?: () => Date
  /** Default invite lifetime; `DEFAULT_INVITE_TTL_SECONDS`. */
  inviteTtlSeconds?: number
}

export interface CreateUserInput {
  email: string
  /** bcrypt digest; a plaintext value is refused. */
  passwordHash: string
  role?: AccountRole
}

export interface CreatedInvite {
  invite: AccountInvite
  /** The one and only time the raw token leaves the store. */
  token: string
}

export interface ConsumeInviteInput {
  email: string
  passwordHash: string
}

export interface AccountStore {
  readonly dir: string
  users(): AccountUser[]
  count(): number
  findById(id: string): AccountUser | undefined
  findByEmail(email: string): AccountUser | undefined
  createUser(input: CreateUserInput): AccountUser
  /** bcrypt compare; a match on a disabled account still answers null. */
  verifyPassword(email: string, password: string): Promise<AccountUser | null>
  /** Revokes that user's sessions by moving the epoch forward. */
  bumpSessionEpoch(id: string): AccountUser | undefined
  /** Sets `disabledAt` and bumps the epoch once; a second call is a no-op. */
  disable(id: string): AccountUser | undefined
  createInvite(input: { createdBy: string; ttlSeconds?: number }): CreatedInvite
  invites(): AccountInvite[]
  /** Marks the invite used and creates its account in one atomic write. */
  consumeInvite(token: string, input: ConsumeInviteInput): AccountUser
}

export function newUserId(): string {
  return `u_${randomBytes(12).toString("base64url")}`
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function createAccountStore(options: AccountStoreOptions): AccountStore {
  const path = join(options.dir, ACCOUNT_STORE_FILE)
  const now = options.now ?? (() => new Date())
  const inviteTtlSeconds = options.inviteTtlSeconds ?? DEFAULT_INVITE_TTL_SECONDS

  // A missing file is a fresh store; anything else that fails to read or parse
  // stops the boot instead of letting the bootstrap recreate the admin.
  let state: Persisted = empty()
  let raw: string | undefined
  try {
    raw = readFileSync(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw corrupt(`cannot read ${path} (${(error as NodeJS.ErrnoException).code ?? "unknown"})`)
    }
  }
  if (raw !== undefined) {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      throw corrupt(`${path} is not valid JSON`)
    }
    state = validate(parsed)
  }

  /** Writes the given state; the in-memory `state` changes only after success. */
  function persist(next: Persisted): void {
    mkdirSync(options.dir, { recursive: true, mode: DIR_MODE })
    const temporary = join(options.dir, `${ACCOUNT_STORE_FILE}.${process.pid}.${randomUUID()}.tmp`)
    try {
      writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: FILE_MODE })
      chmodSync(temporary, FILE_MODE)
      renameSync(temporary, path)
      chmodSync(path, FILE_MODE)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }

  function save(next: Persisted): void {
    persist(next)
    state = next
  }

  /** Validates and builds a row without writing; shared by create and invite. */
  function buildUser(input: CreateUserInput): AccountUser {
    const email = normalizeEmail(input.email)
    if (!isValidEmail(email)) {
      throw new AccountStoreError("invalid_email", "email must be one address")
    }
    if (!isBcryptHash(input.passwordHash)) {
      throw new AccountStoreError(
        "invalid_password_hash",
        "passwordHash must be a bcrypt digest ($2a$, $2b$, $2y$)",
      )
    }
    if (state.users.some((row) => row.email === email)) {
      throw new AccountStoreError("email_taken", "an account with this email exists")
    }
    const timestamp = now().toISOString()
    return {
      id: newUserId(),
      email,
      passwordHash: input.passwordHash,
      role: input.role ?? "user",
      sessionEpoch: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
  }

  function updateUser(id: string, change: (user: AccountUser) => AccountUser): AccountUser | undefined {
    const found = state.users.find((row) => row.id === id)
    if (!found) return undefined
    const updated = change(found)
    save({ ...state, users: state.users.map((row) => (row.id === id ? updated : row)) })
    return copyUser(updated)
  }

  return {
    dir: options.dir,
    users: () => state.users.map(copyUser),
    count: () => state.users.length,
    findById: (id) => {
      const found = state.users.find((row) => row.id === id)
      return found ? copyUser(found) : undefined
    },
    findByEmail: (email) => {
      const normalized = normalizeEmail(email)
      const found = state.users.find((row) => row.email === normalized)
      return found ? copyUser(found) : undefined
    },
    createUser: (input) => {
      const user = buildUser(input)
      save({ ...state, users: [...state.users, user] })
      return copyUser(user)
    },
    verifyPassword: async (email, password) => {
      const normalized = normalizeEmail(email)
      const found = state.users.find((row) => row.email === normalized)
      if (!found) return null
      let matches = false
      try {
        matches = await compare(password, found.passwordHash)
      } catch {
        matches = false
      }
      if (!matches || found.disabledAt) return null
      return copyUser(found)
    },
    bumpSessionEpoch: (id) =>
      updateUser(id, (user) => ({
        ...user,
        sessionEpoch: user.sessionEpoch + 1,
        updatedAt: now().toISOString(),
      })),
    disable: (id) => {
      const found = state.users.find((row) => row.id === id)
      if (!found) return undefined
      if (found.disabledAt) return copyUser(found)
      const timestamp = now().toISOString()
      return updateUser(id, (user) => ({
        ...user,
        disabledAt: timestamp,
        sessionEpoch: user.sessionEpoch + 1,
        updatedAt: timestamp,
      }))
    },
    createInvite: (input) => {
      const token = randomBytes(INVITE_TOKEN_BYTES).toString("base64url")
      const ttlSeconds = input.ttlSeconds ?? inviteTtlSeconds
      const invite: AccountInvite = {
        tokenHash: hashInviteToken(token),
        role: "user",
        expiresAt: new Date(now().getTime() + ttlSeconds * 1000).toISOString(),
        createdBy: input.createdBy,
      }
      save({ ...state, invites: [...state.invites, invite] })
      return { invite: copyInvite(invite), token }
    },
    invites: () => state.invites.map(copyInvite),
    consumeInvite: (token, input) => {
      const tokenHash = hashInviteToken(token)
      const invite = state.invites.find((row) => row.tokenHash === tokenHash)
      if (!invite) throw new AccountStoreError("invite_invalid", "invite token is unknown")
      if (invite.usedAt) throw new AccountStoreError("invite_used", "invite was already used")
      if (Date.parse(invite.expiresAt) <= now().getTime()) {
        throw new AccountStoreError("invite_expired", "invite has expired")
      }
      const user = buildUser({ ...input, role: invite.role })
      const used: AccountInvite = {
        ...invite,
        usedAt: now().toISOString(),
        usedBy: user.id,
      }
      save({
        version: ACCOUNT_STORE_VERSION,
        users: [...state.users, user],
        invites: state.invites.map((row) => (row.tokenHash === tokenHash ? used : row)),
      })
      return copyUser(user)
    },
  }
}
