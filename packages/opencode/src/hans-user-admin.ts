import { BackendError } from "./errors"
import { HansClient, HansHttpError } from "./hans-client"
import { runWithHansUser } from "./hans-identity"
import type { HansProvisionedAccount } from "./index"

/** Sanitized Hans user row as the admin API returns it (no digest). */
export interface HansAdminUser {
  username: string
  role: string
  externalId: string | null
  disabled: boolean
}

export interface HansAdminUserResponse {
  user?: unknown
}

/** What one idempotent provisioning call changed. */
export type HansProvisionOutcome = "created" | "updated" | "unchanged"

export function publicUser(value: unknown): HansAdminUser {
  if (value === null || typeof value !== "object") {
    throw new BackendError("unavailable", "Hans returned an invalid provisioned user")
  }
  const record = value as Record<string, unknown>
  if (
    typeof record.username !== "string" ||
    typeof record.role !== "string" ||
    !(record.externalId === null || typeof record.externalId === "string") ||
    typeof record.disabled !== "boolean"
  ) {
    throw new BackendError("unavailable", "Hans returned an invalid provisioned user")
  }
  return {
    username: record.username,
    role: record.role,
    externalId: record.externalId,
    disabled: record.disabled,
  }
}

function hansRole(role: HansProvisionedAccount["role"]): string {
  return role === "super-admin" ? "admin" : "openchat"
}

/**
 * Synchronizes one BFF account through Hans 0.14's explicit admin API.
 *
 * The external ID is the stable BFF account id. If deployment seeding already
 * created the username without an external ID, the 409 recovery reads that
 * exact user and backfills the mapping; it never adopts a different username
 * returned for a colliding external ID.
 *
 * The outcome lets the runtime mirror count its run: `created` after a POST,
 * `updated` when an existing row was patched, `unchanged` when it already
 * matched.
 */
export async function provisionHansAccount(
  client: HansClient,
  account: HansProvisionedAccount,
  actorID: string,
): Promise<HansProvisionOutcome> {
  const username = account.id
  const externalId = account.id
  const role = hansRole(account.role)
  const desired = { username, externalId, role, disabled: account.disabled }

  return runWithHansUser(actorID, async () => {
    let user: HansAdminUser
    let created = false
    try {
      const answer = await client.requestJson<HansAdminUserResponse>(
        "POST",
        "/api/admin/users",
        desired,
      )
      user = publicUser(answer?.user)
      created = true
    } catch (error) {
      if (!(error instanceof HansHttpError) || error.status !== 409) throw error
      let existing: HansAdminUser
      try {
        const fetched = await client.requestJson<HansAdminUserResponse>(
          "GET",
          `/api/admin/users/${encodeURIComponent(username)}`,
        )
        existing = publicUser(fetched?.user)
      } catch (readError) {
        if (readError instanceof HansHttpError && readError.status === 404) throw error
        throw readError
      }
      if (existing.username !== username) {
        throw new BackendError("conflict", "Hans account identity does not match OpenChat")
      }
      if (existing.externalId !== null && existing.externalId !== externalId) {
        throw new BackendError("conflict", "Hans account is mapped to a different OpenChat account")
      }
      user = existing
    }

    if (user.username !== username) {
      throw new BackendError("conflict", "Hans account identity does not match OpenChat")
    }
    if (user.externalId !== null && user.externalId !== externalId) {
      throw new BackendError("conflict", "Hans account is mapped to a different OpenChat account")
    }

    if (
      user.externalId !== externalId ||
      user.role !== role ||
      user.disabled !== account.disabled
    ) {
      const updated = await client.requestJson<HansAdminUserResponse>(
        "PATCH",
        `/api/admin/users/${encodeURIComponent(username)}`,
        { externalId, role, disabled: account.disabled },
      )
      user = publicUser(updated?.user)
      if (
        user.username !== username ||
        user.externalId !== externalId ||
        user.role !== role ||
        user.disabled !== account.disabled
      ) {
        throw new BackendError("unavailable", "Hans did not apply the OpenChat account mapping")
      }
      return created ? "created" : "updated"
    }
    return created ? "created" : "unchanged"
  })
}
