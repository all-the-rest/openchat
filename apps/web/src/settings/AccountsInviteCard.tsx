import type { RefObject } from "react"
import { useT } from "../i18n/provider"

export interface AccountsInviteCardProps {
  inviteUrl: string | null
  inviteCopied: boolean
  inviteBusy: boolean
  inviteError: string | null
  inviteUrlRef: RefObject<HTMLInputElement | null>
  create: () => void
  copy: () => void
}

/**
 * The one-time invite card (#80): React-owned, because it holds the revealed
 * credential and its clipboard copy. The accounts island never receives the
 * invite URL - it is a security boundary (#165).
 */
export function AccountsInviteCard({
  inviteUrl,
  inviteCopied,
  inviteBusy,
  inviteError,
  inviteUrlRef,
  create,
  copy,
}: AccountsInviteCardProps) {
  const t = useT()
  return (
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
  )
}
