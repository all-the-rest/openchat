import { useId, useState } from "react"
import { NavLink } from "react-router-dom"
import { MoreIcon, PlusIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { CompanionCreateDialog } from "./CompanionCreateDialog"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { CompanionProfile } from "./CompanionProfile"
import { COMPANION_CAP, useCompanions } from "./useCompanions"

/**
 * Persistent rows directly below New chat. One row per Companion, one shared
 * store, no fabricated conversation: an empty inventory shows only the create
 * action, and a failed read shows a retry instead of a fake row.
 */
export function CompanionEntry({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT()
  const { companions, loading, failed, reload } = useCompanions()
  const [creating, setCreating] = useState(false)
  const [profileID, setProfileID] = useState<string | null>(null)
  const panelID = useId()

  const canCreate = !loading && !failed && companions.length < COMPANION_CAP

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
          {companions.map((companion) => (
            <li key={companion.id} className="relative flex items-stretch gap-0.5">
              <NavLink
                to={`/agent/${companion.id}`}
                data-testid="companion-row"
                data-companion-id={companion.id}
                onClick={() => onNavigate?.()}
                className={({ isActive }) =>
                  `flex min-w-0 flex-1 items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
                    isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
                  }`
                }
              >
                <CompanionPetSprite petID={companion.petID} state="idle" size={26} />
                <span className="min-w-0 flex-1 truncate">{companion.displayName}</span>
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
          ))}
        </ul>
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
    </nav>
  )
}
