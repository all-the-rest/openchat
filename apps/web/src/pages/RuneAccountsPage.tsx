import type { AccountRole } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { AccountsInviteCard } from "../settings/AccountsInviteCard"
import { useAccountsSettings } from "../settings/useAccountsSettings"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { RuneSurface } from "../rune/RuneSurface"

const ROLES: readonly AccountRole[] = ["user", "admin", "super-admin"]

function isRole(value: unknown): value is AccountRole {
  return typeof value === "string" && ROLES.includes(value as AccountRole)
}

/**
 * The Accounts sub-view: the list, the mutations and the permission mirror
 * stay in React (`useAccountsSettings`); the island renders them and reports
 * intents back. The one-time invite card and its clipboard copy stay
 * React-owned (the island never receives the invite URL).
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneAccountsPage() {
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const {
    client,
    rows,
    loadFailed,
    inviteUrl,
    inviteCopied,
    inviteBusy,
    inviteError,
    inviteUrlRef,
    busyId,
    failedId,
    email,
    isAdmin,
    reload,
    run,
    create,
    copy,
    mayAdminister,
    mayAssignRole,
  } = useAccountsSettings()

  const status = !isAdmin ? "forbidden" : loadFailed ? "error" : rows === null ? "loading" : "ready"

  return (
    <div data-testid="rune-accounts" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("accounts.title")}
      </h2>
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
      {isAdmin ? (
        <div className="mx-auto w-full max-w-[768px] px-4 pb-4">
          <AccountsInviteCard
            inviteUrl={inviteUrl}
            inviteCopied={inviteCopied}
            inviteBusy={inviteBusy}
            inviteError={inviteError}
            inviteUrlRef={inviteUrlRef}
            create={() => void create()}
            copy={() => void copy()}
          />
        </div>
      ) : null}
    </div>
  )
}
