import { useId, useMemo, useState, type CSSProperties } from "react"
import { NavLink } from "react-router-dom"
import { usePendingApprovals } from "../approvals/usePendingApprovals"
import { useSessions } from "../chat/sessions"
import { MoreIcon, PlusIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { CompanionCreateDialog } from "./CompanionCreateDialog"
import { CompanionOnboarding } from "./CompanionOnboarding"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { CompanionProfile } from "./CompanionProfile"
import { CompanionStatusLine } from "./CompanionStatusLine"
import { companionStatus } from "./companion-status"
import { companionPetState } from "./pet-state"
import { COMPANION_CAP, useCompanions } from "./useCompanions"

// Narrowest 230 pt card copy column: SessionSidebar's `w-[340px] max-w-[85vw]`
// resolves to min(340, 0.85 * 320) = 272 pt at a 320 px viewport, minus 24 pt
// nav `px-3` = 248 pt card, minus 2 pt `border-subtle` and 16 pt `p-2` = 230 pt.
// Conservative code-point columns leave margin for wide CJK and emoji at
// 14 px / 20 pt `text-sm` title and 13 px / 17 pt `text-xs` body lines.
// Mirrored in `companion_entry_onboarding_card_copy.rs`.
const TITLE_COLUMNS = 16
const BODY_COLUMNS = 17
const TITLE_LINE = 20
const BODY_LINE = 17
const BODY_MARGIN = 2 // mt-0.5
export const COMPANION_ENTRY_ONBOARDING_CARD_COPY_MIN_SEAT = 39
export const COMPANION_ENTRY_ONBOARDING_CARD_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `companion_entry_onboarding_card_copy.rs`; null above the cap keeps visible DOM copy. */
export function companionEntryOnboardingCardCopySeat(
  titleText: string,
  bodyText: string,
): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const required = TITLE_LINE * titleLines + BODY_MARGIN + BODY_LINE * bodyLines
  return required > COMPANION_ENTRY_ONBOARDING_CARD_COPY_MAX_SEAT
    ? null
    : Math.max(COMPANION_ENTRY_ONBOARDING_CARD_COPY_MIN_SEAT, required)
}

/**
 * Persistent rows directly below New chat. One row per Companion, one shared
 * store, no fabricated conversation: an empty inventory shows the first-run
 * setup card and the create action, and a failed read shows a retry instead of
 * a fake row.
 *
 * Each row's helper line reports only states the shipped signals prove: the
 * session pause flag from `useSessions` and pending approval requests from the
 * shared approvals store (already polled by the sidebar badge, so no second
 * fetch). Running/error states need a live run signal and stay omitted.
 */
export function CompanionEntry({
  onNavigate,
  appsAvailable = false,
}: {
  onNavigate?: () => void
  /** From `/api/info`; the onboarding's apps step is an entry point only when true. */
  appsAvailable?: boolean
}) {
  const t = useT()
  const { companions, loading, failed, reload } = useCompanions()
  const { sessions } = useSessions()
  const approvals = usePendingApprovals()
  const [creating, setCreating] = useState(false)
  const [onboarding, setOnboarding] = useState(false)
  const [profileID, setProfileID] = useState<string | null>(null)
  const panelID = useId()

  const canCreate = !loading && !failed && companions.length < COMPANION_CAP
  // A failed poll keeps stale rows in the store; neither an absent nor a stale
  // answer may turn into a claimed "active".
  const approvalsKnown = approvals.data !== null && !approvals.failed
  const waitingSessions = useMemo(
    () => new Set((approvals.data?.requests ?? []).map((request) => request.sessionID)),
    [approvals.data],
  )

  const cardTitle = t("companion.onboarding.cardTitle")
  const cardBody = t("companion.onboarding.cardBody")
  const cardSeat = companionEntryOnboardingCardCopySeat(cardTitle, cardBody)
  const cardSeatStyle =
    cardSeat === null
      ? undefined
      : ({ "--companion-entry-onboarding-card-copy-seat": `${cardSeat}px` } as CSSProperties)

  return (
    <nav aria-label={t("companion.entry.navLabel")} data-testid="companion-nav" className="px-3 pt-2">
      {loading ? (
        <p role="status" data-testid="companion-loading" className="px-2 py-1 text-xs text-muted">
          {t("companion.entry.loading")}
        </p>
      ) : null}
      {failed ? (
        <div role="alert" data-testid="companion-load-error" className="flex items-center gap-2 px-2 py-1 text-xs text-error">
          <span className="min-w-0 flex-1">{t("companion.entry.loadFailed")}</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="btn btn-ghost btn-xs text-error pointer-coarse:min-h-11"
          >
            {t("companion.entry.retry")}
          </button>
        </div>
      ) : null}

      {!loading && !failed && companions.length > 0 ? (
        <ul data-testid="companion-list" aria-label={t("companion.entry.listLabel")} className="flex flex-col gap-0.5">
          {companions.map((companion) => {
            const paused = sessions.find((session) => session.id === companion.sessionID)?.paused
            const waitingForInput = approvalsKnown
              ? waitingSessions.has(companion.sessionID)
              : undefined
            const status = companionStatus({ paused, waitingForInput })
            return (
              <li key={companion.id} className="relative flex items-stretch gap-0.5">
                <NavLink
                  to={`/agent/${companion.id}`}
                  data-testid="companion-row"
                  data-companion-id={companion.id}
                  onClick={() => onNavigate?.()}
                  className={({ isActive }) =>
                    `group flex min-w-0 flex-1 items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                      isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <CompanionPetSprite
                        petID={companion.petID}
                        state={companionPetState({ paused, waitingForInput })}
                        size={26}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{companion.displayName}</span>
                        <CompanionStatusLine status={status} selected={isActive} />
                      </span>
                    </>
                  )}
                </NavLink>
                <button
                  type="button"
                  data-testid="companion-profile-trigger"
                  data-companion-profile-trigger=""
                  aria-label={t("companion.entry.profile", { name: companion.displayName })}
                  aria-expanded={profileID === companion.id}
                  aria-controls={profileID === companion.id ? panelID : undefined}
                  onClick={() => setProfileID((current) => (current === companion.id ? null : companion.id))}
                  className="btn btn-ghost btn-xs my-0.5 shrink-0 px-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                >
                  <MoreIcon className="size-4" />
                </button>
                {profileID === companion.id ? (
                  <CompanionProfile
                    companion={companion}
                    panelID={panelID}
                    onClose={() => setProfileID(null)}
                  />
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}

      {!loading && !failed && companions.length === 0 ? (
        <div
          data-testid="companion-onboarding-card"
          className={`mb-1 rounded-row border border-subtle bg-surface p-2${cardSeat === null ? "" : " relative"}`}
          style={cardSeatStyle}
        >
          <div
            className={cardSeat === null ? "" : "min-h-[var(--companion-entry-onboarding-card-copy-seat)]"}
          >
            <p className="break-words text-sm font-medium">{cardTitle}</p>
            <p className="mt-0.5 break-words text-xs text-muted">{cardBody}</p>
          </div>
          {cardSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[calc(var(--companion-entry-onboarding-card-copy-seat)+8px)]"
            >
              <RuneSurface
                island="openchat-companion-entry-onboarding-card-copy"
                props={{ titleText: cardTitle, bodyText: cardBody, seat: cardSeat }}
                className="h-full w-full"
              />
            </div>
          )}
          <button
            type="button"
            data-testid="companion-onboarding-start"
            onClick={() => setOnboarding(true)}
            className="btn btn-primary btn-xs mt-2 pointer-coarse:min-h-11"
          >
            {t("companion.onboarding.start")}
          </button>
        </div>
      ) : null}

      {canCreate ? (
        <button
          type="button"
          data-testid="companion-new"
          onClick={() => setCreating(true)}
          className="btn btn-ghost btn-sm mt-0.5 w-full justify-start gap-2 pointer-coarse:min-h-11"
        >
          <PlusIcon className="size-4" />
          {t("companion.entry.new")}
        </button>
      ) : null}
      {!loading && !failed && !canCreate ? (
        <p className="px-2 py-1 text-xs text-muted">{t("companion.entry.capHint")}</p>
      ) : null}

      {creating ? (
        <CompanionCreateDialog onClose={() => setCreating(false)} />
      ) : null}
      {onboarding ? (
        <CompanionOnboarding
          appsAvailable={appsAvailable}
          onClose={() => setOnboarding(false)}
        />
      ) : null}
    </nav>
  )
}
