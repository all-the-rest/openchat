import type { PetRecord } from "@openchat/contracts"
import { useId, useState } from "react"
import { PetSprite } from "../companion/PetSprite"
import { PRESET_PET_ID } from "../companion/pet-state"
import { PRESET_PET_SHEET, usePets } from "../companion/usePets"
import { useT } from "../i18n/provider"
import { PetEditDialog } from "./PetEditDialog"
import { PetCreation } from "./PetCreation"
import { PetRow } from "./PetRow"
import { PetUpload } from "./PetUpload"
import { useHeadingFocus } from "./useSettleFocus"

const HEADING = "text-sm font-semibold text-secondary"
const rowClass = (active: boolean) =>
  `rounded-card border bg-surface p-2 ${active ? "border-primary" : "border-subtle"}`

/**
 * `/settings/pets` management home (#89 slice B): upload, one radio list over
 * the single cleared preset plus the owner's own pets, per-row metadata edit,
 * BFF sheet download and confirmed delete. The active choice is browser-local
 * until the Companion selection seat lands (slice C); no share action exists
 * because no sharing backend does.
 */
export function PetsSettings() {
  const t = useT()
  const headingRef = useHeadingFocus()
  const presetID = useId()
  const { pets, loading, failed, activePetId, setActivePet, reload, remove } = usePets()
  const [editing, setEditing] = useState<{ pet: PetRecord; trigger: HTMLElement | null } | null>(null)

  return (
    <div className="flex flex-col gap-6" data-testid="settings-pets">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("pets.title")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("pets.description")}</p>
      </div>

      <PetUpload />

      <PetCreation />

      <section aria-label={t("pets.presets")}>
        <h3 className={HEADING}>{t("pets.presets")}</h3>
        <ul className="mt-2">
          <li
            data-testid="pet-preset-row"
            data-active={activePetId === PRESET_PET_ID ? "true" : "false"}
            className={rowClass(activePetId === PRESET_PET_ID)}
          >
            <div className="flex items-start gap-2">
              <input
                id={presetID}
                type="radio"
                name="active-pet"
                data-testid="pet-preset-radio"
                checked={activePetId === PRESET_PET_ID}
                onChange={() => setActivePet(PRESET_PET_ID)}
                className="mt-1 accent-primary"
              />
              <label htmlFor={presetID} className="flex min-w-0 flex-1 items-center gap-3">
                <PetSprite sheet={PRESET_PET_SHEET} state="idle" size={40} className="shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {t("pets.presetCatName")}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {t("pets.presetCatDescription")}
                  </span>
                </span>
              </label>
            </div>
          </li>
        </ul>
      </section>

      <section aria-label={t("pets.ownPets")}>
        <h3 className={HEADING}>{t("pets.ownPets")}</h3>
        {loading ? (
          <p role="status" data-testid="pets-loading" className="mt-2 text-sm text-muted">
            {t("pets.loading")}
          </p>
        ) : failed ? (
          <div className="mt-2">
            <p role="alert" data-testid="pets-load-error" className="text-sm text-error">
              {t("pets.loadFailed")}
            </p>
            <button
              type="button"
              data-testid="pets-retry"
              onClick={() => void reload()}
              className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("pets.retry")}
            </button>
          </div>
        ) : pets.length === 0 ? (
          <p data-testid="pets-empty" className="mt-2 text-sm text-muted">
            {t("pets.empty")}
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {pets.map((pet) => (
              <PetRow
                key={pet.id}
                pet={pet}
                active={activePetId === pet.id}
                onSelect={setActivePet}
                onEdit={(pet, trigger) => setEditing({ pet, trigger })}
                onDelete={remove}
              />
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted">{t("pets.activeHint")}</p>
      </section>

      {editing ? (
        <PetEditDialog
          pet={editing.pet}
          returnFocus={editing.trigger}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  )
}
