import type { PetRecord } from "@openchat/contracts"
import { useId, useState, type CSSProperties } from "react"
import { PetSprite } from "../companion/PetSprite"
import { PRESET_PET_ID } from "../companion/pet-state"
import { PRESET_PET_SHEET, usePets } from "../companion/usePets"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { PetEditDialog } from "./PetEditDialog"
import { PetCreation } from "./PetCreation"
import { PetRow } from "./PetRow"
import { PetUpload } from "./PetUpload"
import { useHeadingFocus } from "./useSettleFocus"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `pets_settings_header_copy.rs`: 14 heading columns =
// 20.57 pt/col (> 15 pt em at 20 px `text-xl font-semibold`), 18 description
// columns = 16.0 pt/col (> 10.5 pt em at 14 px `text-sm`).
const HEADING_COLUMNS = 14
const DESCRIPTION_COLUMNS = 18
const HEADING_LINE = 30 // --text-xl--line-height: 1.875rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const PETS_SETTINGS_HEADER_COPY_MIN_SEAT = 54
export const PETS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `pets_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function petsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > PETS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(PETS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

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
  const headingText = t("pets.title")
  const descriptionText = t("pets.description")
  const seat = petsSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--pets-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <div className="flex flex-col gap-6" data-testid="settings-pets">
      <div
        className={seat === null ? "" : "relative min-h-[var(--pets-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none break-words">
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--pets-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-pets-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--pets-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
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
