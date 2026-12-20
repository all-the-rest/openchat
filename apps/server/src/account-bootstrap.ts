/**
 * First-boot super-admin creation (#94, slice A).
 *
 * Kept apart from the store so each file stays within the length budget: the
 * store owns the record, this module owns the one-time decision to create the
 * deployment's admin from the environment credential.
 */
import { hash } from "bcryptjs"
import type { AccountStore, AccountUser } from "./account-store"
import { AccountStoreError } from "./account-store"

/** bcrypt cost for hashed passwords; tests lower it to stay fast. */
export const DEFAULT_BCRYPT_COST = 12

/** bcrypt digest for a new account; cost 12 unless a caller (tests) lowers it. */
export function hashAccountPassword(
  password: string,
  cost = DEFAULT_BCRYPT_COST,
): Promise<string> {
  return hash(password, cost)
}

export interface AdminBootstrapInput {
  /** Normalized login identity, from `OPENCHAT_ADMIN_EMAIL`. */
  email: string
  /** Environment password; empty when a hash is configured. */
  password: string
  /** Environment bcrypt digest; preferred over hashing the plaintext. */
  passwordHash: string
  /**
   * Stable gate identity for the first admin (header mode). Owner-configured,
   * never auto-created: without it the bootstrap admin is unreachable through
   * the Authentik gate on a fresh deployment.
   */
  externalId?: string
  /** Cost for hashing a plaintext password; tests lower it. */
  bcryptCost?: number
}

/**
 * Creates the deployment's first super-admin when the store has no account.
 * Idempotent by design: an existing store is never rewritten, so a changed
 * environment credential, email or role on a later boot cannot reset the
 * account's password, role or session epoch.
 */
export async function bootstrapAdminAccount(
  store: AccountStore,
  input: AdminBootstrapInput,
): Promise<AccountUser | undefined> {
  if (store.count() > 0) return undefined
  if (!input.passwordHash && !input.password) {
    throw new AccountStoreError(
      "invalid_password_hash",
      "bootstrap needs OPENCHAT_PASSWORD or OPENCHAT_PASSWORD_HASH",
    )
  }
  const passwordHash =
    input.passwordHash || (await hashAccountPassword(input.password, input.bcryptCost))
  return store.createUser({
    email: input.email,
    passwordHash,
    role: "super-admin",
    ...(input.externalId ? { externalId: input.externalId } : {}),
  })
}

/**
 * Header mode is unreachable when no identity maps to an account: the
 * Authentik gate authenticates the browser, but the BFF has no `externalId`
 * to look up. Only an ENABLED bound account counts - `findIdentityAccount`
 * rejects a disabled one, so accepting it here would boot a deployment nobody
 * can sign in to. With a configured id, that id must belong to an enabled
 * account (the bind above runs first); without one, any enabled bound account
 * is enough.
 */
export function requireUsableHeaderIdentity(
  store: AccountStore,
  configuredExternalId: string,
): void {
  const configured = configuredExternalId.trim()
  const enabled = store.users().filter((user) => !user.disabledAt && user.externalId)
  if (configured) {
    if (enabled.some((user) => user.externalId === configured)) return
    throw new Error(
      "AUTH_MODE=header: OPENCHAT_ADMIN_EXTERNAL_ID is not bound to an enabled account: nobody could sign in",
    )
  }
  if (enabled.length > 0) return
  throw new Error(
    "AUTH_MODE=header needs OPENCHAT_ADMIN_EXTERNAL_ID (or an enabled account already bound to an externalId): nobody could sign in",
  )
}

export interface AdminExternalIdInput {
  /** `OPENCHAT_ADMIN_EXTERNAL_ID`: the stable hashed Authentik uid. */
  externalId: string
  /** Normalized admin login, from `OPENCHAT_ADMIN_EMAIL`. */
  adminEmail: string
  /** One operator line on an actual bind; nothing on a no-op. */
  log?: (message: string) => void
}

/**
 * Binds the owner's gate identity to the existing super-admin on a later boot
 * (header mode). `bootstrapAdminAccount` only runs on an empty store, so
 * without this an established deployment switching to header mode would have
 * no account reachable through the gate.
 *
 * Idempotent: a second boot finds the id already held and does nothing. It
 * never overwrites a different id and refuses an ambiguous target instead of
 * guessing, because a wrong bind either locks the owner out or grants the
 * wrong gate identity an admin account.
 */
export function bindAdminExternalId(
  store: AccountStore,
  input: AdminExternalIdInput,
): AccountUser | undefined {
  const externalId = input.externalId.trim()
  if (!externalId) return undefined
  const byEmail = store.findByEmail(input.adminEmail)
  // The configured admin address must name the authority we intend to bind:
  // binding the owner's gate identity to a regular or disabled account would
  // either grant it a non-admin account or lock the owner out.
  if (byEmail && (byEmail.role !== "super-admin" || byEmail.disabledAt)) {
    throw new AccountStoreError(
      "external_id_conflict",
      "OPENCHAT_ADMIN_EMAIL does not name an enabled super-admin; refusing to bind OPENCHAT_ADMIN_EXTERNAL_ID to it",
    )
  }
  const enabledSupers = store
    .users()
    .filter((user) => user.role === "super-admin" && !user.disabledAt)
  let target: AccountUser
  const [onlySuper] = enabledSupers
  if (byEmail) {
    target = byEmail
  } else if (onlySuper && enabledSupers.length === 1) {
    target = onlySuper
  } else if (enabledSupers.length === 0) {
    throw new AccountStoreError(
      "external_id_ambiguous",
      "OPENCHAT_ADMIN_EXTERNAL_ID: no enabled super-admin to bind; create one first",
    )
  } else {
    throw new AccountStoreError(
      "external_id_ambiguous",
      "OPENCHAT_ADMIN_EXTERNAL_ID: several enabled super-admins; set OPENCHAT_ADMIN_EMAIL to choose",
    )
  }
  const holder = store.findByExternalId(externalId)
  if (holder) {
    if (holder.id === target.id) return undefined
    throw new AccountStoreError(
      "external_id_taken",
      `OPENCHAT_ADMIN_EXTERNAL_ID is already bound to account ${holder.id}; refusing to rebind it`,
    )
  }
  if (target.externalId) {
    throw new AccountStoreError(
      "external_id_conflict",
      `account ${target.id} already has a different externalId; refusing to overwrite it`,
    )
  }
  const bound = store.setExternalId(target.id, externalId)
  if (bound) input.log?.(`bound OPENCHAT_ADMIN_EXTERNAL_ID to account ${target.id}`)
  return bound
}
