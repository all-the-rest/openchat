import type { AccountRole } from "@openchat/contracts"
import { useAccountsSettings } from "../settings/useAccountsSettings"
import { RuneSurface } from "../rune/RuneSurface"

const ROLES: readonly AccountRole[] = ["user", "admin", "super-admin"]

function isRole(value: unknown): value is AccountRole {
  return typeof value === "string" && ROLES.includes(value as AccountRole)
}

/**
 * Development parity route for the Rune Accounts sub-view (#165). The list,
 * the mutations and the permission mirror stay in React
 * (`useAccountsSettings`); the island renders them and reports intents back.
 * The one-time invite card and its clipboard copy stay React-owned, so
 * `/settings/accounts` keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneAccountsPage() {
  const {
    client,
    rows,
    loadFailed,
    busyId,
    failedId,
    email,
    isAdmin,
    reload,
    run,
    mayAdminister,
    mayAssignRole,
  } = useAccountsSettings()

  const status = !isAdmin ? "forbidden" : loadFailed ? "error" : rows === null ? "loading" : "ready"

  return (
    <div data-testid="rune-accounts" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-accounts"
          className="h-[1400px] w-full"
          props={{
            status,
            rows: (rows ?? []).map((row) => ({
              id: row.id,
              email: row.email,
              role: row.role,
              disabled: Boolean(row.disabledAt),
              self: row.email === email,
              canAdminister: mayAdminister(row),
              canAssignRole: mayAssignRole(row),
            })),
            busyID: busyId ?? "",
            actionFailed: failedId !== null,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as {
              action?: unknown
              account?: unknown
              role?: unknown
            }
            if (change.action === "retry") {
              void reload()
              return
            }
            if (typeof change.account !== "string") return
            const id = change.account
            if (change.action === "set-role" && isRole(change.role)) {
              void run(id, () => client.setAccountRole(id, change.role as AccountRole))
            } else if (change.action === "enable") {
              void run(id, () => client.setAccountDisabled(id, false))
            } else if (change.action === "disable") {
              void run(id, () => client.setAccountDisabled(id, true))
            }
          }}
        />
      </div>
    </div>
  )
}
