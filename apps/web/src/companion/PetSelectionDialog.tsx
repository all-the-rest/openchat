import type { Companion, CompanionUpdate, PetRecord } from "@openchat/contracts"
import { useEffect, useId, useRef, useState } from "react"
import { useT } from "../i18n/provider"
import { requestComposerFill } from "../chat/composerFill"
import { PetSprite } from "./PetSprite"
import {
  PRESET_PET_ID,
  sheetForPet,
  spriteVersionForPet,
} from "./pet-state"
import { useCompanions } from "./useCompanions"
import { usePets } from "./usePets"

const NICKNAME_MAX = 80
const TILE = "rounded-card border p-1.5 text-center hover:bg-hover"
const TILE_SELECTED = "border-primary ring-2 ring-primary"
const TILE_PLAIN = "border-subtle"

/**
 * The single pet-selection dialog (#89 slice C, spec 02 OBS-053): one centred
 * modal opened from the Companion profile's pet tile and name. A tile selection
 * previews immediately; Save appears only after a committed change and PATCHes
 * the Companion record; closing discards the draft. The create action seeds the
 * conversation composer with an editable prompt and never sends it.
 */
export function PetSelectionDialog({
  companion,
  onClose,
}: {
  companion: Companion
  onClose(): void
}) {
  const t = useT()
  const { pets, loading, failed, reload } = usePets()
  const { update } = useCompanions()
  const titleID = useId()
  const nicknameID = useId()
  const nicknameRef = useRef<HTMLInputElement>(null)
  const restoreTo = useRef<HTMLElement | null>(null)
  const [selected, setSelected] = useState(companion.petID ?? PRESET_PET_ID)
  const [nickname, setNickname] = useState(companion.petNickname ?? "")
  const [pending, setPending] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  const savedPetID = companion.petID ?? PRESET_PET_ID
  const savedNickname = companion.petNickname ?? ""
  const trimmedNickname = nickname.trim()
  const dirty = selected !== savedPetID || trimmedNickname !== savedNickname

  useEffect(() => {
    restoreTo.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    nicknameRef.current?.focus()
    return () => restoreTo.current?.focus()
  }, [])

  const close = () => {
    if (pending) return
    onClose()
  }

  const save = async () => {
    if (pending || !dirty) return
    const patch: CompanionUpdate = {}
    if (selected !== savedPetID) patch.petID = selected
    if (trimmedNickname !== savedNickname) patch.petNickname = trimmedNickname
    setPending(true)
    setSaveFailed(false)
    try {
      await update(companion.id, patch)
      onClose()
    } catch {
      // The shared store published nothing on failure; the draft stays open.
      setSaveFailed(true)
      setPending(false)
    }
  }

  const createPet = () => {
    requestComposerFill(companion.sessionID, t("companion.pets.createSeed"))
    onClose()
  }

  const tile = (petID: string, label: string, version: 1 | 2) => {
    const active = selected === petID
    return (
      <button
        key={petID}
        type="button"
        data-testid="pet-choice"
        data-pet-id={petID}
        aria-pressed={active}
        aria-label={label}
        disabled={pending}
        onClick={() => {
          setSelected(petID)
          if (saveFailed) setSaveFailed(false)
        }}
        className={`${TILE} ${active ? TILE_SELECTED : TILE_PLAIN}`}
      >
        <PetSprite
          sheet={sheetForPet(petID, pets)}
          state="idle"
          size={48}
          spriteVersion={version}
          className="mx-auto"
        />
        <span className="mt-1 block truncate text-xs">{label}</span>
      </button>
    )
  }

  return (
    <div
      data-pet-dialog=""
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return
        // The profile popover owns its own Escape; the dialog is nested in it.
        event.stopPropagation()
        close()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleID}
        data-testid="pet-selection-dialog"
        className="flex max-h-full w-full max-w-md flex-col rounded-card border border-subtle bg-surface shadow-lg"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-subtle p-4">
          <h2 id={titleID} className="min-w-0 flex-1 text-lg font-semibold">
            {t("companion.pets.title")}
          </h2>
          {dirty ? (
            <button
              type="button"
              data-testid="pet-selection-save"
              disabled={pending}
              onClick={() => void save()}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {pending ? t("companion.pets.saving") : t("companion.pets.save")}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="pet-selection-close"
            aria-label={t("companion.pets.close")}
            onClick={close}
            disabled={pending}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("companion.pets.close")}
          </button>
        </header>

        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
          <div
            data-testid="pet-selection-preview"
            aria-label={t("companion.pets.preview")}
            role="img"
            className="flex min-h-32 items-center justify-center rounded-card border border-subtle bg-app p-4"
          >
            <PetSprite
              sheet={sheetForPet(selected, pets)}
              state="idle"
              size={112}
              spriteVersion={spriteVersionForPet(selected, pets)}
            />
          </div>

          <div>
            <label htmlFor={nicknameID} className="block text-sm font-medium">
              {t("companion.pets.nickname")}
            </label>
            <input
              ref={nicknameRef}
              id={nicknameID}
              data-testid="pet-selection-nickname"
              type="text"
              maxLength={NICKNAME_MAX}
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value)
                if (saveFailed) setSaveFailed(false)
              }}
              className="mt-1 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
            />
          </div>

          <section aria-label={t("companion.pets.presets")}>
            <h3 className="text-sm font-semibold text-secondary">
              {t("companion.pets.presets")}
            </h3>
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
              {tile(PRESET_PET_ID, t("pets.presetCatName"), 2)}
            </div>
          </section>

          <section aria-label={t("companion.pets.ownPets")}>
            <h3 className="text-sm font-semibold text-secondary">
              {t("companion.pets.ownPets")}
            </h3>
            {loading ? (
              <p role="status" className="mt-2 text-sm text-muted">
                {t("pets.loading")}
              </p>
            ) : failed ? (
              <div className="mt-2 flex items-center gap-2 text-sm text-error">
                <span className="min-w-0 flex-1">{t("pets.loadFailed")}</span>
                <button
                  type="button"
                  onClick={() => void reload()}
                  className="btn btn-ghost btn-xs text-error pointer-coarse:min-h-11"
                >
                  {t("pets.retry")}
                </button>
              </div>
            ) : pets.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t("pets.empty")}</p>
            ) : (
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                {pets.map((pet: PetRecord) =>
                  tile(pet.id, pet.name, pet.atlas.version),
                )}
              </div>
            )}
            <button
              type="button"
              data-testid="pet-selection-create"
              disabled={pending}
              onClick={createPet}
              className="btn btn-ghost btn-sm mt-2 w-full justify-start pointer-coarse:min-h-11"
            >
              {t("companion.pets.create")}
            </button>
          </section>

          {saveFailed ? (
            <p role="alert" data-testid="pet-selection-error" className="text-sm text-error">
              {t("companion.pets.saveFailed")}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  )
}
