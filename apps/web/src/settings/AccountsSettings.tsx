import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import type { AccountRole, AccountSummary, InviteCreateResponse } from "@openchat/contracts"
import { api } from "../api/client"
import { useAuthOrNull } from "../auth/provider"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import { useHeadingFocus } from "./useSettleFocus"

/** The BFF calls this page needs; injectable so tests stub them without fetch. */
export interface AccountsApi {
  accounts(): Promise<{ accounts: AccountSummary[] }>
  setAccountRole(id: string, role: AccountRole): Promise<unknown>
  setAccountDisabled(id: string, disabled: boolean): Promise<unknown>
  createInvite(): Promise<InviteCreateResponse>
}

export interface AccountsSettingsProps {
  client?: AccountsApi
  /** Embedding/test override; defaults to the signed-in account. */
  viewer?: { email: string | null; role: AccountRole | null }
}

const ROLES: readonly AccountRole[] = ["user", "admin", "super-admin"]

const ROLE_LABEL: Record<AccountRole, MessageKey> = {
  user: "accounts.roleUser",
  admin: "accounts.roleAdmin",
  "super-admin": "accounts.roleSuperAdmin",
}

const ROW = "flex flex-wrap items-center justify-between gap-3 border-b border-subtle py-3"
const SELECT = "select select-bordered select-sm min-h-11 lg:min-h-0"
const ACTION = "btn btn-ghost btn-sm min-h-11 lg:min-h-0 pointer-coarse:min-h-11"

/**
 * Account administration (#94, slice C): list accounts, assign roles and
 * disable or re-enable them. The BFF enforces every rule; this page mirrors
 * them so it never offers an action the server would refuse - an admin only
 * administers regular users, a super-admin everyone else, nobody their own
 * account, and the last super-admin protections live on the server.
 */
export function AccountsSettings({ client = api, viewer }: AccountsSettingsProps = {}) {
  const t = useT()
  const headingRef = useHeadingFocus()
  const auth = useAuthOrNull()
  const email = viewer ? viewer.email : (auth?.user ?? null)
  const role = viewer ? viewer.role : (auth?.role ?? null)
  const isSuperAdmin = role === "super-admin"
  const isAdmin = role === "admin" || isSuperAdmin

  const [rows, setRows] = useState<AccountSummary[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [failedId, setFailedId] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  // The raw invite URL lives in component state only: never storage or logs,
  // and it disappears on reload. The BFF keeps just the token digest.
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [inviteCopied, setInviteCopied] = useState(false)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteError, setInviteError] = useState<"failed" | "copyFailed" | null>(null)
  const inviteUrlRef = useRef<HTMLInputElement>(null)

  // The link appears after an async create: move focus to it so the keyboard
  // user does not have to hunt for the new field.
  useEffect(() => {
    if (inviteUrl) inviteUrlRef.current?.focus()
  }, [inviteUrl])

  const reload = useCallback(async (): Promise<void> => {
    setLoadFailed(false)
    try {
      const response = await client.accounts()
      setRows(response.accounts)
    } catch {
      setRows(null)
      setLoadFailed(true)
    }
  }, [client])

  useEffect(() => {
    if (!isAdmin) return
    void reload()
  }, [isAdmin, reload])

  /** Runs one mutation, then reloads so the page shows the server's truth. */
  async function run(id: string, action: () => Promise<unknown>): Promise<void> {
    setBusyId(id)
    setFailedId(null)
    try {
      await action()
      setConfirmId(null)
      await reload()
    } catch {
      setFailedId(id)
    } finally {
      setBusyId(null)
    }
  }

  /** Reveals the one-time link in memory; a later click replaces it. */
  async function create(): Promise<void> {
    setInviteBusy(true)
    setInviteError(null)
    setInviteCopied(false)
    try {
      const { token } = await client.createInvite()
      // Fragments are not sent in HTTP requests or Referer headers, keeping
      // the one-time credential out of proxy access logs.
      const url = `${window.location.origin}/accept-invite#token=${encodeURIComponent(token)}`
      setInviteUrl(url)
    } catch {
      setInviteUrl(null)
      setInviteError("failed")
    } finally {
      setInviteBusy(false)
    }
  }

  async function copy(): Promise<void> {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setInviteCopied(true)
      setInviteError(null)
    } catch {
      // Keep the link visible so it can still be selected by hand.
      setInviteCopied(false)
      setInviteError("copyFailed")
    }
  }

  function mayAdminister(row: AccountSummary): boolean {
    if (row.email === email) return false
    if (isSuperAdmin) return true
    return role === "admin" && row.role === "user"
  }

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
          onClick={() => void run(row.id, () => client.setAccountDisabled(row.id, false))}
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
            onClick={() => void run(row.id, () => client.setAccountDisabled(row.id, true))}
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
    <section aria-label={t("accounts.title")} data-testid="accounts-settings">
      <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-secondary outline-none">
        {t("accounts.title")}
      </h2>
      <p className="mt-1 text-sm text-secondary">{t("accounts.description")}</p>

      {isAdmin ? (
        <div className="mt-4 rounded-card border border-subtle bg-surface p-4" data-testid="accounts-invite">
          {/* Mounted before any announcement: a live region created together
              with its text is not reliably announced. */}
          <span role="status" aria-live="polite" className="sr-only" data-testid="invite-live">
            {inviteUrl
              ? inviteCopied
                ? t("invites.copied")
                : t("invites.revealNotice")
              : ""}
          </span>
          <h3 className="text-sm font-semibold">{t("invites.createTitle")}</h3>
          <p className="mt-1 text-xs text-muted">{t("invites.createDescription")}</p>
          <button
            type="button"
            data-testid="invite-create"
            disabled={inviteBusy}
            aria-busy={inviteBusy}
            onClick={() => void create()}
            className="btn btn-sm mt-3 min-h-11 pointer-coarse:min-h-11 lg:min-h-0"
          >
            {inviteBusy
              ? t("invites.creating")
              : t(inviteUrl ? "invites.createAnother" : "invites.create")}
          </button>

          {inviteUrl ? (
            <div className="mt-3" data-testid="invite-reveal">
              <div className="alert alert-warning text-xs">
                {t("invites.revealNotice")}
              </div>
              <div className="join mt-2 w-full">
                <input
                  readOnly
                  ref={inviteUrlRef}
                  aria-label={t("invites.revealTitle")}
                  data-testid="invite-url"
                  value={inviteUrl}
                  onFocus={(event) => event.currentTarget.select()}
                  className="input join-item min-w-0 flex-1 overflow-x-auto font-mono"
                />
                <button
                  type="button"
                  data-testid="invite-copy"
                  onClick={() => void copy()}
                  className="btn join-item"
                >
                  {t(inviteCopied ? "invites.copied" : "invites.copy")}
                </button>
              </div>
            </div>
          ) : null}

          {inviteError ? (
            <p role="alert" className="mt-2 text-sm text-error" data-testid="invite-error">
              {t(inviteError === "copyFailed" ? "invites.copyFailed" : "invites.createFailed")}
            </p>
          ) : null}
        </div>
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
                  {isSuperAdmin && !self ? (
                    <select
                      aria-label={t("accounts.role")}
                      className={SELECT}
                      value={row.role}
                      disabled={busy}
                      data-testid={`account-role-${row.email}`}
                      onChange={(event) => {
                        const next = event.target.value as AccountRole
                        if (next !== row.role) {
                          void run(row.id, () => client.setAccountRole(row.id, next))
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
