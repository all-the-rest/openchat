import type { AccountRole, AccountSummary, InviteCreateResponse } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import { api } from "../api/client"
import { useAuthOrNull } from "../auth/provider"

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

export interface AccountsSettingsState {
  client: AccountsApi
  rows: AccountSummary[] | null
  loadFailed: boolean
  busyId: string | null
  failedId: string | null
  confirmId: string | null
  inviteUrl: string | null
  inviteCopied: boolean
  inviteBusy: boolean
  inviteError: "failed" | "copyFailed" | null
  inviteUrlRef: RefObject<HTMLInputElement | null>
  email: string | null
  role: AccountRole | null
  isAdmin: boolean
  isSuperAdmin: boolean
  setConfirmId: (id: string | null) => void
  reload: () => Promise<void>
  run: (id: string, action: () => Promise<unknown>) => Promise<void>
  create: () => Promise<void>
  copy: () => Promise<void>
  mayAdminister: (row: AccountSummary) => boolean
  mayAssignRole: (row: AccountSummary) => boolean
}

/**
 * Account administration state (#94), shared by the React view and the Rune
 * parity island: the list, the role/disable mutations, the one-time invite link
 * and the permission mirror. The BFF enforces every rule; this mirrors them so
 * it never offers an action the server would refuse - an admin only
 * administers regular users, a super-admin everyone else, nobody their own
 * account, and the last super-admin protections live on the server.
 */
export function useAccountsSettings({
  client = api,
  viewer,
}: AccountsSettingsProps = {}): AccountsSettingsState {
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

  function mayAssignRole(row: AccountSummary): boolean {
    return isSuperAdmin && row.email !== email
  }

  return {
    client,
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
    role,
    isAdmin,
    isSuperAdmin,
    setConfirmId,
    reload,
    run,
    create,
    copy,
    mayAdminister,
    mayAssignRole,
  }
}
