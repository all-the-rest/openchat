/**
 * One downstream provisioning seam for account changes (#94, #187).
 *
 * Auth, invite and administration mutations all map an account into its
 * downstream (Hans) identity as the first enabled super-admin. Kept in one
 * module so the actor rule and the sanitized failure answer cannot drift
 * between routes.
 */
import type { AccountStore } from "./account-store"
import type { SessionAccount } from "./auth"

/** Fixed, sanitized answer for a provisioning failure; upstream detail never leaks. */
export const PROVISION_ERROR_CODE = "provisioning_unavailable"
export const PROVISION_ERROR_MESSAGE =
  "Account setup is temporarily unavailable. Please try again later."

/**
 * The deployment maps an account change into its downstream identity.
 * Optional: isolated tests and Basic mode keep their old semantics when no
 * provisioner is wired. The app, not the client, picks `actorId`; the callback
 * never receives a token or an upstream secret.
 */
export type ProvisionAccount = (account: SessionAccount, actorId: string) => Promise<void>

export interface AccountProvisionDeps {
  accounts?: AccountStore
  provisionAccount?: ProvisionAccount
}

/** The account that performs the downstream change: first enabled super-admin. */
export function provisioningActor(accounts: AccountStore): string | undefined {
  return accounts.users().find((user) => user.role === "super-admin" && !user.disabledAt)?.id
}

/** A store row or a session snapshot; the password digest is always stripped. */
export type ProvisionableAccount = SessionAccount & { passwordHash?: string }

/**
 * Maps one account change downstream. Resolves true when there is nothing to
 * do or the mapping succeeded; false when no actor exists or it failed. Never
 * throws and never echoes upstream detail.
 */
export function createAccountProvisioner(
  deps: AccountProvisionDeps,
): (account: ProvisionableAccount) => Promise<boolean> {
  return async (account) => {
    if (!deps.provisionAccount || !deps.accounts) return true
    const actorId = provisioningActor(deps.accounts)
    if (!actorId) return false
    const { passwordHash: _passwordHash, ...safeAccount } = account
    try {
      await deps.provisionAccount(safeAccount, actorId)
      return true
    } catch {
      console.warn("[openchat] downstream account provisioning failed")
      return false
    }
  }
}
