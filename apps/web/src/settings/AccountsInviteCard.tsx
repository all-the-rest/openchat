import type { CSSProperties, RefObject } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Conservative code-point columns for the narrowest 254 pt invite-card copy
 * column (320 px viewport − 32 pt `RuneAccountsPage` `px-4` − 32 pt card `p-4`
 * − 2 pt card `border`). Mirrored by `TITLE_COLUMNS`/`DESCRIPTION_COLUMNS` and
 * `host_seat` in `apps/web-rune/src/accounts_invite_copy.rs`.
 */
const TITLE_COLUMNS = 18
const DESCRIPTION_COLUMNS = 24
const TITLE_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_LINE = 17 // --text-xs--line-height: 1.0625rem
const COPY_GAP = 4 // mt-1
const MIN_SEAT = 41
const MAX_SEAT = 160

/**
 * Exact island canvas height in points for the h3 + p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/accounts_invite_copy.rs`. Returns null instead of clipping
 * when the uncapped height exceeds the 160 pt canvas limit; the host then keeps
 * the DOM copy and never mounts the island.
 */
export function accountsInviteCopySeat(
  titleText: string,
  descriptionText: string,
): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const descriptionLines = Math.max(
    1,
    Math.ceil([...descriptionText].length / DESCRIPTION_COLUMNS),
  )
  const required =
    TITLE_LINE * titleLines + COPY_GAP + DESCRIPTION_LINE * descriptionLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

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
 * invite URL - it is a security boundary (#165). Only the two localized copy
 * lines are painted by `openchat-accounts-invite-copy`; every control, the
 * live region and the revealed link stay host DOM.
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
  const titleText = t("invites.createTitle")
  const descriptionText = t("invites.createDescription")
  const seat = accountsInviteCopySeat(titleText, descriptionText)
  const seatStyle = {
    "--accounts-invite-copy-seat": `${seat ?? 0}px`,
  } as CSSProperties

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
          {seat === null ? (
            <>
              <h3 className="text-sm font-semibold">{titleText}</h3>
              <p className="mt-1 text-xs text-muted">{descriptionText}</p>
            </>
          ) : (
            <div
              className="relative min-h-[var(--accounts-invite-copy-seat)]"
              style={seatStyle}
            >
              <h3 className="text-sm font-semibold">{titleText}</h3>
              <p className="mt-1 text-xs text-muted">{descriptionText}</p>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[var(--accounts-invite-copy-seat)]"
              >
                <RuneSurface
                  island="openchat-accounts-invite-copy"
                  props={{ titleText, descriptionText, seat }}
                  className="h-[var(--accounts-invite-copy-seat)] w-full"
                />
              </div>
            </div>
          )}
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
