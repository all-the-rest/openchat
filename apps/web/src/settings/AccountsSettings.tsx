import type { AccountRole, AccountSummary } from "@openchat/contracts"
import type { CSSProperties, ReactNode } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { AccountsInviteCard } from "./AccountsInviteCard"
import type { MessageKey } from "../i18n"
import { useHeadingFocus } from "./useSettleFocus"
import { useAccountsSettings, type AccountsSettingsProps } from "./useAccountsSettings"

export type { AccountsApi, AccountsSettingsProps } from "./useAccountsSettings"

const ROLES: readonly AccountRole[] = ["user", "admin", "super-admin"]

const ROLE_LABEL: Record<AccountRole, MessageKey> = {
  user: "accounts.roleUser",
  admin: "accounts.roleAdmin",
  "super-admin": "accounts.roleSuperAdmin",
}

const ROW = "flex flex-wrap items-center justify-between gap-3 border-b border-subtle py-3"
const SELECT = "select select-bordered select-sm min-h-11 lg:min-h-0"
const ACTION = "btn btn-ghost btn-sm min-h-11 lg:min-h-0 pointer-coarse:min-h-11"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout` `px-4`.
// Mirrored in `accounts_settings_header_copy.rs`: 20 heading and 20 description
// columns = 14.40 pt/col, wider than one full-width 14 px `text-sm` glyph.
const HEADING_COLUMNS = 20
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const ACCOUNTS_SETTINGS_HEADER_COPY_MIN_SEAT = 44
export const ACCOUNTS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `accounts_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function accountsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > ACCOUNTS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(ACCOUNTS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

/**
 * Account administration (#94, slice C): list accounts, assign roles and
 * disable or re-enable them. The BFF enforces every rule; this page mirrors
 * them so it never offers an action the server would refuse - an admin only
 * administers regular users, a super-admin everyone else, nobody their own
 * account, and the last super-admin protections live on the server.
 */
export function AccountsSettings({ client, viewer }: AccountsSettingsProps = {}) {
  const t = useT()
  const headingRef = useHeadingFocus()
  const {
    client: accountsClient,
    rows,
    loadFailed,
    busyId,
    failedId,
    confirmId,
    inviteUrl,
    inviteCopied,
    inviteBusy,
    inviteError,
    inviteUrlRef,
    email,
    isAdmin,
    setConfirmId,
    reload,
    run,
    create,
    copy,
    mayAdminister,
    mayAssignRole,
  } = useAccountsSettings({ client, viewer })
  const headingText = t("accounts.title")
  const descriptionText = t("accounts.description")
  const seat = accountsSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--accounts-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

  function rowActions(row: AccountSummary): ReactNode {
    const busy = busyId === row.id
    if (!mayAdminister(row)) return null
    if (row.disabledAt) {
      return (
        <button
          type="button"
          className={ACTION}
          disabled={busy}
          aria-busy={busy}
          data-testid={`account-toggle-${row.email}`}
          onClick={() => void run(row.id, () => accountsClient.setAccountDisabled(row.id, false))}
        >
          {t("accounts.enable")}
        </button>
      )
    }
    if (confirmId === row.id) {
      return (
        <span className="flex items-center gap-2" data-testid={`account-confirm-${row.email}`}>
          <span className="text-xs text-secondary">
            {t("accounts.confirmDisable", { email: row.email })}
          </span>
          <button
            type="button"
            className="btn btn-error btn-sm min-h-11 lg:min-h-0 pointer-coarse:min-h-11"
            disabled={busy}
            aria-busy={busy}
            data-testid={`account-confirm-disable-${row.email}`}
            onClick={() => void run(row.id, () => accountsClient.setAccountDisabled(row.id, true))}
          >
            {t("accounts.disable")}
          </button>
          <button
            type="button"
            className={ACTION}
            disabled={busy}
            onClick={() => setConfirmId(null)}
          >
            {t("accounts.cancel")}
          </button>
        </span>
      )
    }
    return (
      <button
        type="button"
        className={ACTION}
        disabled={busy}
        aria-busy={busy}
        data-testid={`account-toggle-${row.email}`}
        onClick={() => setConfirmId(row.id)}
      >
        {t("accounts.disable")}
      </button>
    )
  }

  return (
    <section aria-label={headingText} data-testid="accounts-settings">
      <div
        className={seat === null ? "" : "relative min-h-[var(--accounts-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-secondary outline-none break-words">
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-secondary break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--accounts-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-accounts-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--accounts-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

      {isAdmin ? (
        <AccountsInviteCard
          inviteUrl={inviteUrl}
          inviteCopied={inviteCopied}
          inviteBusy={inviteBusy}
          inviteError={inviteError}
          inviteUrlRef={inviteUrlRef}
          create={() => void create()}
          copy={() => void copy()}
        />
      ) : null}

      {!isAdmin ? (
        <p className="mt-4 text-sm text-secondary" data-testid="accounts-forbidden">
          {t("accounts.forbidden")}
        </p>
      ) : null}

      {isAdmin && rows === null && !loadFailed ? (
        <p className="mt-4 text-sm text-secondary" data-testid="accounts-loading">
          {t("accounts.loading")}
        </p>
      ) : null}

      {isAdmin && loadFailed ? (
        <div className="mt-4 flex items-center gap-3" data-testid="accounts-load-error">
          <p className="text-sm text-error">{t("accounts.loadFailed")}</p>
          <button type="button" className={ACTION} onClick={() => void reload()}>
            {t("accounts.retry")}
          </button>
        </div>
      ) : null}

      {rows !== null ? (
        <ul className="mt-2" data-testid="accounts-list">
          {rows.map((row) => {
            const self = row.email === email
            const busy = busyId === row.id
            return (
              <li key={row.id} className={ROW} data-testid={`account-row-${row.email}`}>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {row.email}
                    {self ? (
                      <span className="badge badge-ghost badge-sm ml-2">{t("accounts.you")}</span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-xs text-muted" data-testid={`account-status-${row.email}`}>
                    {t(row.disabledAt ? "accounts.disabled" : "accounts.active")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {mayAssignRole(row) ? (
                    <select
                      aria-label={t("accounts.role")}
                      className={SELECT}
                      value={row.role}
                      disabled={busy}
                      data-testid={`account-role-${row.email}`}
                      onChange={(event) => {
                        const next = event.target.value as AccountRole
                        if (next !== row.role) {
                          void run(row.id, () => accountsClient.setAccountRole(row.id, next))
                        }
                      }}
                    >
                      {ROLES.map((option) => (
                        <option key={option} value={option}>
                          {t(ROLE_LABEL[option])}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="badge badge-outline badge-sm" data-testid={`account-role-${row.email}`}>
                      {t(ROLE_LABEL[row.role])}
                    </span>
                  )}
                  {rowActions(row)}
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}

      {failedId ? (
        <p role="alert" className="mt-3 text-sm text-error" data-testid="accounts-action-error">
          {t("accounts.actionFailed")}
        </p>
      ) : null}
    </section>
  )
}
