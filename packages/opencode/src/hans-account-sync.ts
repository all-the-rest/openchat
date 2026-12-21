/**
 * Runtime mirror of the OpenChat account store into Hans' user table (#205).
 *
 * Hans rows are created when an account appears, but nothing removed them when
 * an account was disabled or deleted later. This module lists the Hans users
 * once per run, reuses the per-account provisioning, and sweeps managed
 * `u_...` users that no OpenChat account owns: disable first, delete only when
 * the row is already disabled and no residue (owned sessions, a refused
 * delete) remains. Unmanaged users (`hans`, `admin`, the sync user) are never
 * touched.
 *
 * Every admin call runs as the dedicated sync identity (`runWithHansUser`);
 * the BFF is the trusted SSO peer, so it may present that name itself. One
 * user's failure is counted and the loop continues; the summary carries
 * counts only, never usernames or secrets.
 */
import { BackendError } from "./errors"
import { HansClient, HansHttpError } from "./hans-client"
import { runWithHansUser } from "./hans-identity"
import { asRecord } from "./hans-records"
import {
  provisionHansAccount,
  publicUser,
  type HansAdminUser,
  type HansAdminUserResponse,
} from "./hans-user-admin"
import type { HansProvisionedAccount, HansReconcileSummary } from "./index"

/** Hans usernames below this prefix belong to the OpenChat account mirror. */
export const MANAGED_HANS_USER_PREFIX = "u_"

/** One listing is bounded; a deployment larger than this is a bug, not a loop. */
export const MAX_HANS_USERS = 10_000

/** What a delete did: the row is gone either way. */
export type HansDeleteOutcome = "deleted" | "missing"

export interface HansReconcileOptions {
  /**
   * Residue probe for an already disabled orphan. Defaults to listing that
   * user's sessions; tests inject a fixed answer.
   */
  hasSessions?: (username: string) => Promise<boolean>
}

/**
 * Strict reading of `GET /api/admin/users`. Hans answers the sanitized rows
 * either bare or under `users`; every row is normalized like a single user
 * answer, so an unknown shape fails instead of being guessed.
 */
function readUserList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  const record = asRecord(value)
  if (record !== undefined && Array.isArray(record.users)) return record.users
  throw new BackendError("unavailable", "Hans returned an invalid user list")
}

export async function listHansUsers(client: HansClient): Promise<HansAdminUser[]> {
  const body = await client.requestJson<unknown>("GET", "/api/admin/users")
  const rows = readUserList(body)
  if (rows.length > MAX_HANS_USERS) {
    throw new BackendError("unavailable", "Hans returned too many users")
  }
  const users: HansAdminUser[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const user = publicUser(row)
    if (seen.has(user.username)) {
      throw new BackendError("unavailable", "Hans returned a duplicate user")
    }
    seen.add(user.username)
    users.push(user)
  }
  return users
}

/** Disables one Hans user and verifies the answer, like the provisioning patch. */
export async function disableHansUser(
  client: HansClient,
  username: string,
): Promise<HansAdminUser> {
  const answer = await client.requestJson<HansAdminUserResponse>(
    "PATCH",
    `/api/admin/users/${encodeURIComponent(username)}`,
    { disabled: true },
  )
  const user = publicUser(answer?.user)
  if (user.username !== username || !user.disabled) {
    throw new BackendError("unavailable", "Hans did not disable the user")
  }
  return user
}

/** Deletes one Hans user; a 404 means another run or an operator was first. */
export async function deleteHansUser(
  client: HansClient,
  username: string,
): Promise<HansDeleteOutcome> {
  try {
    await client.requestJson<unknown>("DELETE", `/api/admin/users/${encodeURIComponent(username)}`)
    return "deleted"
  } catch (error) {
    if (error instanceof HansHttpError && error.status === 404) return "missing"
    throw error
  }
}

/**
 * Whether the user still owns sessions. `GET /api/sessions` is owner-scoped,
 * so it runs as that user and any returned row is residue. An unreadable
 * answer throws; the caller then keeps the user disabled instead of deleting.
 */
async function userHasSessions(client: HansClient, username: string): Promise<boolean> {
  const body = await runWithHansUser(username, () =>
    client.requestJson<unknown>("GET", "/api/sessions"),
  )
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) {
    throw new BackendError("unavailable", "Hans returned an invalid session list")
  }
  return data.length > 0
}

/**
 * One idempotent mirror run. The summary is bounded and secret-free:
 *
 * - `created` / `updated`: store accounts newly mapped or repaired in Hans,
 * - `disabled`: enabled orphans disabled in this run,
 * - `deleted`: disabled orphans whose row is gone (deleted or already 404),
 * - `kept`: disabled orphans kept because sessions remain or Hans refused,
 * - `failed`: per-user operations that errored (transport, bad answer).
 */
export async function reconcileHansAccounts(
  client: HansClient,
  accounts: HansProvisionedAccount[],
  syncUser: string,
  options: HansReconcileOptions = {},
): Promise<HansReconcileSummary> {
  const summary: HansReconcileSummary = {
    created: 0,
    updated: 0,
    disabled: 0,
    deleted: 0,
    kept: 0,
    failed: 0,
  }
  const hasSessions =
    options.hasSessions ?? ((username: string) => userHasSessions(client, username))
  const storeIDs = new Set(accounts.map((account) => account.id))
  await runWithHansUser(syncUser, async () => {
    const users = await listHansUsers(client)
    for (const account of accounts) {
      try {
        const outcome = await provisionHansAccount(client, account, syncUser)
        if (outcome === "created") summary.created += 1
        else if (outcome === "updated") summary.updated += 1
      } catch {
        summary.failed += 1
      }
    }
    for (const user of users) {
      if (!user.username.startsWith(MANAGED_HANS_USER_PREFIX)) continue
      if (user.username === syncUser || storeIDs.has(user.username)) continue
      if (!user.disabled) {
        // Disable first; a later run decides whether it may be deleted.
        try {
          await disableHansUser(client, user.username)
          summary.disabled += 1
        } catch {
          summary.failed += 1
        }
        continue
      }
      // Already disabled: delete only without residue. An unreadable probe
      // keeps it disabled instead of guessing that nothing remains.
      try {
        if (await hasSessions(user.username)) {
          summary.kept += 1
          continue
        }
      } catch {
        summary.kept += 1
        continue
      }
      try {
        await deleteHansUser(client, user.username)
        summary.deleted += 1
      } catch (error) {
        // A refused delete leaves the same safe disabled row; only a real
        // transport/answer failure is counted as failed.
        if (error instanceof HansHttpError) summary.kept += 1
        else summary.failed += 1
      }
    }
  })
  return summary
}
