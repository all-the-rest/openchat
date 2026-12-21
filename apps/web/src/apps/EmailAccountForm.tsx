import { useState, type FormEvent } from "react"
import type {
  EmailAccountCreate,
  EmailAccountSummary,
  EmailAccountUpdate,
  EmailAuthKind,
} from "@openchat/contracts"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

/**
 * Create/edit form of one mailbox (#161). The parent owns the request and the
 * error mapping; this form owns only the draft.
 *
 * Secrets are write-only inputs: on edit they start empty and an empty value
 * is omitted from the request, which keeps the stored credential. Switching
 * the sign-in method is the one case that must bring a new credential, so the
 * form sends `authKind` only on create or when it actually changed.
 */
export function EmailAccountForm({
  initial,
  busy,
  problem,
  onSubmit,
  onCancel,
}: {
  initial?: EmailAccountSummary
  busy: boolean
  problem: AppNotice | null
  onSubmit(input: EmailAccountCreate | EmailAccountUpdate): void
  onCancel(): void
}) {
  const t = useT()
  const edit = initial !== undefined
  const [label, setLabel] = useState(initial?.label ?? "")
  const [address, setAddress] = useState(initial?.address ?? "")
  const [username, setUsername] = useState(initial?.username ?? "")
  const [imapHost, setImapHost] = useState(initial?.imap.host ?? "")
  const [imapPort, setImapPort] = useState(String(initial?.imap.port ?? 993))
  const [imapSecure, setImapSecure] = useState(initial?.imap.secure ?? true)
  const [smtpHost, setSmtpHost] = useState(initial?.smtp.host ?? "")
  const [smtpPort, setSmtpPort] = useState(String(initial?.smtp.port ?? 465))
  const [smtpSecure, setSmtpSecure] = useState(initial?.smtp.secure ?? true)
  const [authKind, setAuthKind] = useState<EmailAuthKind>(initial?.authKind ?? "password")
  const [password, setPassword] = useState("")
  const [accessToken, setAccessToken] = useState("")
  const [refreshToken, setRefreshToken] = useState("")
  const [clientId, setClientId] = useState("")
  const [clientSecret, setClientSecret] = useState("")
  const [tokenUrl, setTokenUrl] = useState("")
  const [scope, setScope] = useState("")
  const [draftsFolder, setDraftsFolder] = useState(initial?.draftsFolder ?? "")
  const [sentFolder, setSentFolder] = useState(initial?.sentFolder ?? "")
  const [allowDelete, setAllowDelete] = useState(initial?.allowDelete ?? false)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const oauth = authKind === "oauth2"
    const secret: Record<string, string> = {}
    if (!oauth && password.length > 0) secret.password = password
    if (oauth) {
      if (accessToken.length > 0) secret.accessToken = accessToken
      if (refreshToken.length > 0) secret.refreshToken = refreshToken
      if (clientId.length > 0) secret.clientId = clientId
      if (clientSecret.length > 0) secret.clientSecret = clientSecret
      if (tokenUrl.length > 0) secret.tokenUrl = tokenUrl
      if (scope.length > 0) secret.scope = scope
    }
    const input: EmailAccountCreate | EmailAccountUpdate = {
      label,
      address,
      ...(username.trim().length > 0 ? { username } : {}),
      imap: { host: imapHost, port: Number(imapPort), secure: imapSecure },
      smtp: { host: smtpHost, port: Number(smtpPort), secure: smtpSecure },
      ...(!edit || authKind !== initial.authKind ? { authKind } : {}),
      ...(draftsFolder.trim().length > 0 ? { draftsFolder } : {}),
      ...(sentFolder.trim().length > 0 ? { sentFolder } : {}),
      allowDelete,
      ...secret,
    }
    onSubmit(input)
  }

  const field = (id: string, labelKey: Parameters<typeof t>[0]) => (
    <label htmlFor={id} className="text-sm font-medium">
      {t(labelKey)}
    </label>
  )

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-box border border-base-300 p-3">
      <h3 className="text-sm font-semibold">
        {t(edit ? "apps.email.form.editTitle" : "apps.email.form.createTitle")}
      </h3>
      {problem ? <ErrorBanner message={t(problem.key, problem.vars)} /> : null}
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          {field("email-label", "apps.email.form.label")}
          <input
            id="email-label"
            className="input input-sm w-full"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          {field("email-address", "apps.email.form.address")}
          <input
            id="email-address"
            type="email"
            className="input input-sm w-full"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          {field("email-username", "apps.email.form.username")}
          <input
            id="email-username"
            className="input input-sm w-full"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            {field("email-imap-host", "apps.email.form.imapHost")}
            <input
              id="email-imap-host"
              className="input input-sm w-full"
              value={imapHost}
              onChange={(event) => setImapHost(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            {field("email-imap-port", "apps.email.form.imapPort")}
            <input
              id="email-imap-port"
              type="number"
              min={1}
              max={65535}
              className="input input-sm w-full"
              value={imapPort}
              onChange={(event) => setImapPort(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            {field("email-smtp-host", "apps.email.form.smtpHost")}
            <input
              id="email-smtp-host"
              className="input input-sm w-full"
              value={smtpHost}
              onChange={(event) => setSmtpHost(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            {field("email-smtp-port", "apps.email.form.smtpPort")}
            <input
              id="email-smtp-port"
              type="number"
              min={1}
              max={65535}
              className="input input-sm w-full"
              value={smtpPort}
              onChange={(event) => setSmtpPort(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={imapSecure}
              onChange={(event) => setImapSecure(event.target.checked)}
            />
            {t("apps.email.form.imapSecure")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="checkbox checkbox-sm"
              checked={smtpSecure}
              onChange={(event) => setSmtpSecure(event.target.checked)}
            />
            {t("apps.email.form.smtpSecure")}
          </label>
        </div>

        <div className="flex flex-col gap-1">
          {field("email-auth-kind", "apps.email.form.authKind")}
          <select
            id="email-auth-kind"
            className="select select-sm w-full"
            value={authKind}
            onChange={(event) => setAuthKind(event.target.value as EmailAuthKind)}
          >
            <option value="password">{t("apps.email.form.authPassword")}</option>
            <option value="oauth2">{t("apps.email.form.authOauth")}</option>
          </select>
        </div>

        {authKind === "password" ? (
          <div className="flex flex-col gap-1">
            {field("email-password", "apps.email.form.password")}
            <input
              id="email-password"
              type="password"
              autoComplete="new-password"
              className="input input-sm w-full"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {edit ? (
              <span className="text-xs text-muted">{t("apps.email.form.passwordKeep")}</span>
            ) : null}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              {field("email-access-token", "apps.email.form.accessToken")}
              <input
                id="email-access-token"
                type="password"
                autoComplete="new-password"
                className="input input-sm w-full"
                value={accessToken}
                onChange={(event) => setAccessToken(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              {field("email-refresh-token", "apps.email.form.refreshToken")}
              <input
                id="email-refresh-token"
                type="password"
                autoComplete="new-password"
                className="input input-sm w-full"
                value={refreshToken}
                onChange={(event) => setRefreshToken(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1">
              {field("email-token-url", "apps.email.form.tokenUrl")}
              <input
                id="email-token-url"
                type="url"
                className="input input-sm w-full"
                value={tokenUrl}
                onChange={(event) => setTokenUrl(event.target.value)}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                {field("email-client-id", "apps.email.form.clientId")}
                <input
                  id="email-client-id"
                  className="input input-sm w-full"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                {field("email-client-secret", "apps.email.form.clientSecret")}
                <input
                  id="email-client-secret"
                  type="password"
                  autoComplete="new-password"
                  className="input input-sm w-full"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              {field("email-scope", "apps.email.form.scope")}
              <input
                id="email-scope"
                className="input input-sm w-full"
                value={scope}
                onChange={(event) => setScope(event.target.value)}
              />
            </div>
          </>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            {field("email-drafts", "apps.email.form.draftsFolder")}
            <input
              id="email-drafts"
              className="input input-sm w-full"
              value={draftsFolder}
              onChange={(event) => setDraftsFolder(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            {field("email-sent", "apps.email.form.sentFolder")}
            <input
              id="email-sent"
              className="input input-sm w-full"
              value={sentFolder}
              onChange={(event) => setSentFolder(event.target.value)}
            />
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={allowDelete}
            onChange={(event) => setAllowDelete(event.target.checked)}
          />
          <span className="flex flex-col">
            {t("apps.email.form.allowDelete")}
            <span className="text-xs text-muted">{t("apps.email.form.allowDeleteHelp")}</span>
          </span>
        </label>

        <p className="text-xs text-muted">{t("apps.email.form.secretNote")}</p>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary btn-sm" data-testid="email-account-save">
            {t(busy ? "apps.email.form.saving" : "apps.email.form.save")}
          </button>
          <button type="button" className="btn btn-sm" onClick={onCancel} disabled={busy}>
            {t("apps.email.cancel")}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
