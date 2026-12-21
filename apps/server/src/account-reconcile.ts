/**
 * Runtime mirror of the account store into Hans (#205).
 *
 * The BFF is the trusted SSO peer, so it runs the mirror as a dedicated Hans
 * admin (`HANS_SYNC_USER`) instead of borrowing a super-admin identity. The
 * job only exists when the forwarded header is configured: without it the BFF
 * cannot present the sync identity and the sync user is not an admin, so a run
 * could only fail or act as the Basic service user.
 */
import type { ChatBackend } from "@openchat/opencode"
import type { AccountStore } from "./account-store"
import type { EnvConfig } from "./env"

/** Hourly sweep; account changes trigger the same runner immediately. */
export const ACCOUNT_RECONCILE_INTERVAL_MS = 60 * 60 * 1000
/** Let the server settle before the first post-boot sweep. */
export const ACCOUNT_RECONCILE_BOOT_DELAY_MS = 5_000

/**
 * The sync identity, or `undefined` when the mirror must stay off. Requires
 * Hans mode, the forwarded header, and an adapter that can reconcile.
 */
export function hansSyncUser(config: EnvConfig, backend: ChatBackend): string | undefined {
  if (config.BACKEND_MODE !== "hans") return undefined
  if (config.HANS_SSO_HEADER === "") return undefined
  if (!backend.reconcileAccounts) return undefined
  const syncUser = config.HANS_SYNC_USER.trim()
  return syncUser === "" ? undefined : syncUser
}

export type ReconcileAccounts = () => Promise<void>

export interface AccountReconcileOptions {
  accounts: AccountStore
  backend: ChatBackend
  syncUser: string
  log?: (message: string) => void
  warn?: (message: string) => void
}

/**
 * One serialized runner shared by the timer and the post-change triggers, so
 * two runs never interleave their Hans writes. Each run snapshots the store
 * when it starts and logs counts only (the summary has no usernames or
 * secrets). A failed run is caught: the next trigger retries.
 */
export function createAccountReconcile(options: AccountReconcileOptions): ReconcileAccounts {
  const log = options.log ?? ((message: string) => console.log(`[openchat] ${message}`))
  const warn =
    options.warn ?? ((message: string) => console.warn(`[openchat] ${message}`))
  let tail: Promise<void> = Promise.resolve()
  return () => {
    const run = tail.then(async () => {
      const reconcile = options.backend.reconcileAccounts
      if (!reconcile) return
      const accounts = options.accounts.users().map((account) => ({
        id: account.id,
        role: account.role,
        disabled: Boolean(account.disabledAt),
      }))
      try {
        const summary = await reconcile(accounts, options.syncUser)
        log(
          `Hans account mirror: created=${summary.created} updated=${summary.updated} ` +
            `disabled=${summary.disabled} deleted=${summary.deleted} ` +
            `kept=${summary.kept} failed=${summary.failed}`,
        )
      } catch {
        warn("Hans account mirror failed; the next run retries")
      }
    })
    tail = run.catch(() => undefined)
    return run
  }
}
