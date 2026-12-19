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
