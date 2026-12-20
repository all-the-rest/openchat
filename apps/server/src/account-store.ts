/**
 * BFF-owned account and invite store (#94, slice A).
 *
 * The record shape, validation and owner-only file handling live in
 * `account-store-file.ts`; this module owns the store operations. The file
 * lives in `ACCOUNT_STORE_DIR` (a BFF-only volume; default
 * `WORKSPACE_DIR/.accounts`) and a corrupt or unreadable one is a hard error:
 * starting empty would silently bootstrap a fresh super-admin and reset every
 * account's password and epoch.
 */
import { createHash, randomBytes } from "node:crypto"
import { compare } from "bcryptjs"
import { isValidEmail, normalizeEmail } from "./account-email"
import { AccountStoreError } from "./account-store-error"
import {
  ACCOUNT_STORE_VERSION,
  copyInvite,
  copyUser,
  loadAccountState,
  persistAccountState,
} from "./account-store-file"
import { isValidExternalId } from "./external-id"
import type {
  AccountInvite,
  AccountRole,
  AccountUser,
  PersistedAccountStore,
} from "./account-store-file"
import { isBcryptHash } from "./env-auth"

export { ACCOUNT_STORE_FILE, ACCOUNT_STORE_VERSION } from "./account-store-file"
export type { AccountInvite, AccountRole, AccountUser } from "./account-store-file"
export { AccountStoreError } from "./account-store-error"
export type { AccountStoreErrorCode } from "./account-store-error"

export const ACCOUNT_DIR_NAME = ".accounts"
/** Owner decision: invites expire after 7 days unless a caller says otherwise. */
export const DEFAULT_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60
/** 32 random bytes, base64url: 43 characters, the token is shown once. */
export const INVITE_TOKEN_BYTES = 32

/**
 * A valid cost-12 digest of a value no login can supply. Only an empty store
 * reaches it: with any account the unknown-email probe compares against a real
 * stored digest so the work matches the deployment's own bcrypt cost.
 */
const DUMMY_PASSWORD_HASH = "$2b$12$ubvFH5W4NlOriDToy77JJOZVhykC1B1/x37xd696N15uw7DnfZrPW"

/** bcrypt cost field of a validated `$2x$NN$…` digest. */
function bcryptCost(hash: string): number {
  return Number.parseInt(hash.split("$")[2] ?? "", 10) || 0
}

/**
 * The most expensive stored digest. An unknown-email compare must not be
 * cheaper than the priciest account in a store that mixes costs (an imported
 * low-cost hash beside a production one), or the probe would stand out.
 */
function strongestPasswordHash(users: AccountUser[]): string {
  let strongest: string | undefined
  for (const user of users) {
    if (!strongest || bcryptCost(user.passwordHash) > bcryptCost(strongest)) {
      strongest = user.passwordHash
    }
  }
  return strongest ?? DUMMY_PASSWORD_HASH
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
  /** Stable gate identity (hashed Authentik uid); unique when present. */
  externalId?: string
}

export interface CreatedInvite {
  invite: AccountInvite
  /** The one and only time the raw token leaves the store. */
  token: string
}

export interface ConsumeInviteInput {
  email: string
  passwordHash: string
  /** Bound at acceptance in header mode from the trusted identity header. */
  externalId?: string
  /** Creates the account disabled (#187); the caller enables it after provisioning. */
  pending?: boolean
}

export interface AccountStore {
  readonly dir: string
  users(): AccountUser[]
  count(): number
  findById(id: string): AccountUser | undefined
  findByEmail(email: string): AccountUser | undefined
  /** The account bound to a trusted gate identity; never auto-created. */
  findByExternalId(externalId: string): AccountUser | undefined
  /**
   * Binds a gate identity to one account (boot-time admin binding). Refuses a
   * value another account already holds; callers decide whether to overwrite.
   */
  setExternalId(id: string, externalId: string): AccountUser | undefined
  createUser(input: CreateUserInput): AccountUser
  /** bcrypt compare; a match on a disabled account still answers null. */
  verifyPassword(email: string, password: string): Promise<AccountUser | null>
  /** Revokes that user's sessions by moving the epoch forward. */
  bumpSessionEpoch(id: string): AccountUser | undefined
  /**
   * Replaces the bcrypt digest and bumps the epoch in one write, so a password
   * change revokes every cookie minted against the old one.
   */
  changePassword(id: string, passwordHash: string): AccountUser | undefined
  /**
   * Replaces the role and persists it. The caller guards who may assign what
   * (super-admin only) and that the last super-admin is never demoted.
   */
  setRole(id: string, role: AccountRole): AccountUser | undefined
  /** Sets `disabledAt` and bumps the epoch once; a second call is a no-op. */
  disable(id: string): AccountUser | undefined
  /** Clears `disabledAt`; an already-enabled account is returned unchanged. */
  enable(id: string): AccountUser | undefined
  createInvite(input: { createdBy: string; ttlSeconds?: number }): CreatedInvite
  invites(): AccountInvite[]
  /**
   * Cheap pre-check for the accept route: the token exists, is unused and has
   * not expired. One sha256 and a lookup, no hashing of a password. The
   * subsequent `consumeInvite` re-checks atomically, so a race cannot double-use.
   */
  checkInvite(token: string): AccountInvite
  /** Marks the invite used and creates its account in one atomic write. */
  consumeInvite(token: string, input: ConsumeInviteInput): AccountUser
  /**
   * Undoes a pending acceptance whose downstream provisioning failed (#187):
   * removes the account and reopens the invite, but only when the invite is
   * still the one that created this account. Returns whether it rolled back.
   */
  revokeInviteAcceptance(token: string, userId: string): boolean
}

export function newUserId(): string {
  return `u_${randomBytes(12).toString("base64url")}`
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

/** Drops expired invites; used ones stay for the replay error and the audit. */
function pruneExpiredInvites(invites: AccountInvite[], at: number): AccountInvite[] {
  return invites.filter((invite) => invite.usedAt || Date.parse(invite.expiresAt) > at)
}

export function createAccountStore(options: AccountStoreOptions): AccountStore {
  const now = options.now ?? (() => new Date())
  const inviteTtlSeconds = options.inviteTtlSeconds ?? DEFAULT_INVITE_TTL_SECONDS
  let state: PersistedAccountStore = loadAccountState(options.dir)

  function save(next: PersistedAccountStore): void {
    persistAccountState(options.dir, next)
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
    const externalId = input.externalId?.trim() ?? ""
    if (externalId !== "" && !isValidExternalId(externalId)) {
      throw new AccountStoreError("invalid_external_id", "externalId must be one bounded token")
    }
    if (externalId && state.users.some((row) => row.externalId === externalId)) {
      throw new AccountStoreError("external_id_taken", "an account for this identity exists")
    }
    const timestamp = now().toISOString()
    return {
      id: newUserId(),
      email,
      ...(externalId ? { externalId } : {}),
      passwordHash: input.passwordHash,
      role: input.role ?? "user",
      sessionEpoch: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
  }

  /**
   * Resolves a usable invite or throws the accept-route error. Cheap on
   * purpose: the route calls it before spending a bcrypt hash; `consumeInvite`
   * calls it again under the same synchronous step that writes.
   */
  function requireInvite(token: string): AccountInvite {
    const tokenHash = hashInviteToken(token)
    const invite = state.invites.find((row) => row.tokenHash === tokenHash)
    if (!invite) throw new AccountStoreError("invite_invalid", "invite token is unknown")
    if (invite.usedAt) throw new AccountStoreError("invite_used", "invite was already used")
    if (Date.parse(invite.expiresAt) <= now().getTime()) {
      throw new AccountStoreError("invite_expired", "invite has expired")
    }
    return invite
  }

  function updateUser(id: string, change: (user: AccountUser) => AccountUser): AccountUser | undefined {
    const found = state.users.find((row) => row.id === id)
    if (!found) return undefined
    const updated = change(found)
    save({ ...state, users: state.users.map((row) => (row.id === id ? updated : row)) })
    return copyUser(updated)
  }

  function requireHash(passwordHash: string): void {
    if (!isBcryptHash(passwordHash)) {
      throw new AccountStoreError(
        "invalid_password_hash",
        "passwordHash must be a bcrypt digest ($2a$, $2b$, $2y$)",
      )
    }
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
    findByExternalId: (externalId) => {
      const found = state.users.find((row) => row.externalId === externalId)
      return found ? copyUser(found) : undefined
    },
    setExternalId: (id, externalId) => {
      const value = externalId.trim()
      if (!isValidExternalId(value)) {
        throw new AccountStoreError("invalid_external_id", "externalId must be one bounded token")
      }
      if (state.users.some((row) => row.id !== id && row.externalId === value)) {
        throw new AccountStoreError("external_id_taken", "an account for this identity exists")
      }
      return updateUser(id, (user) => ({
        ...user,
        externalId: value,
        updatedAt: now().toISOString(),
      }))
    },
    createUser: (input) => {
      const user = buildUser(input)
      save({ ...state, users: [...state.users, user] })
      return copyUser(user)
    },
    verifyPassword: async (email, password) => {
      const normalized = normalizeEmail(email)
      const found = state.users.find((row) => row.email === normalized)
      // An unknown email still pays one bcrypt compare at this deployment's
      // own cost: probing with a made-up address must take the same work as a
      // real one, or response time confirms which accounts exist. The cost is
      // the strongest stored one, so a mixed store cannot make the probe
      // cheaper than its most expensive account. The outcome is discarded
      // unless the email was found, so a matching dummy can never
      // authenticate.
      const hash = found?.passwordHash ?? strongestPasswordHash(state.users)
      let matches = false
      try {
        matches = await compare(password, hash)
      } catch {
        matches = false
      }
      if (!found || !matches || found.disabledAt) return null
      return copyUser(found)
    },
    bumpSessionEpoch: (id) =>
      updateUser(id, (user) => ({
        ...user,
        sessionEpoch: user.sessionEpoch + 1,
        updatedAt: now().toISOString(),
      })),
    changePassword: (id, passwordHash) => {
      requireHash(passwordHash)
      return updateUser(id, (user) => ({
        ...user,
        passwordHash,
        sessionEpoch: user.sessionEpoch + 1,
        updatedAt: now().toISOString(),
      }))
    },
    setRole: (id, role) =>
      updateUser(id, (user) => ({ ...user, role, updatedAt: now().toISOString() })),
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
    enable: (id) => {
      const found = state.users.find((row) => row.id === id)
      if (!found) return undefined
      if (!found.disabledAt) return copyUser(found)
      return updateUser(id, (user) => {
        const { disabledAt: _disabledAt, ...rest } = user
        return { ...rest, updatedAt: now().toISOString() }
      })
    },
    createInvite: (input) => {
      const token = randomBytes(INVITE_TOKEN_BYTES).toString("base64url")
      const timestamp = now()
      const ttlSeconds = input.ttlSeconds ?? inviteTtlSeconds
      const invite: AccountInvite = {
        tokenHash: hashInviteToken(token),
        role: "user",
        expiresAt: new Date(timestamp.getTime() + ttlSeconds * 1000).toISOString(),
        createdBy: input.createdBy,
      }
      // Expired rows can never be accepted again; dropping them on every
      // write keeps the file bounded without a separate sweeper. Used rows
      // stay: the used-invite error and the audit trail depend on them.
      save({
        ...state,
        invites: [...pruneExpiredInvites(state.invites, timestamp.getTime()), invite],
      })
      return { invite: copyInvite(invite), token }
    },
    invites: () => state.invites.map(copyInvite),
    checkInvite: (token) => copyInvite(requireInvite(token)),
    consumeInvite: (token, input) => {
      // Re-checked here, not only in the route's pre-check: the consume is the
      // atomic step that decides a single use.
      const invite = requireInvite(token)
      const tokenHash = invite.tokenHash
      const built = buildUser({ ...input, role: invite.role })
      // Disabled until provisioning maps the downstream identity (#187).
      const user: AccountUser = input.pending
        ? { ...built, disabledAt: now().toISOString() }
        : built
      const used: AccountInvite = {
        ...invite,
        usedAt: now().toISOString(),
        usedBy: user.id,
      }
      save({
        version: ACCOUNT_STORE_VERSION,
        users: [...state.users, user],
        invites: pruneExpiredInvites(
          state.invites.map((row) => (row.tokenHash === tokenHash ? used : row)),
          now().getTime(),
        ),
      })
      return copyUser(user)
    },
    revokeInviteAcceptance: (token, userId) => {
      const tokenHash = hashInviteToken(token)
      const invite = state.invites.find((row) => row.tokenHash === tokenHash)
      // Only the acceptance that created this account may be rolled back.
      if (!invite || invite.usedBy !== userId) return false
      if (!state.users.some((row) => row.id === userId)) return false
      const { usedAt: _usedAt, usedBy: _usedBy, ...reopened } = invite
      save({
        ...state,
        users: state.users.filter((row) => row.id !== userId),
        invites: state.invites.map((row) => (row.tokenHash === tokenHash ? reopened : row)),
      })
      return true
    },
  }
}
