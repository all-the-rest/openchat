import type { PetRecord } from "@openchat/contracts"
import { useState } from "react"
import { petsApi } from "../api/pets"
import { PRESET_PET_ID } from "../companion/pet-state"
import { usePets } from "../companion/usePets"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { PetCreation } from "../settings/PetCreation"
import { PetEditDialog } from "../settings/PetEditDialog"
import { PetUpload } from "../settings/PetUpload"
import { useHeadingFocus } from "../settings/useSettleFocus"

/**
 * The Pets sub-view: the pet store stays in React (`usePets`); the island
 * renders the choice list and the row action menu (edit/download intents, the
 * confirmed delete) and reports intents back. Upload, creation and the edit
 * dialog stay React-owned and keep their seat around the island.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RunePetsPage() {
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const { pets, loading, failed, activePetId, setActivePet, reload, remove } = usePets()
  const [editing, setEditing] = useState<{ pet: PetRecord; trigger: HTMLElement | null } | null>(
    null,
  )
  const presetActive = activePetId === PRESET_PET_ID
  const [deletingId, setDeletingId] = useState("")
  const [deleteFailedId, setDeleteFailedId] = useState("")

  return (
    <div data-testid="rune-pets" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("pets.title")}
      </h2>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-pets"
          className="h-[1200px] w-full"
          props={{
            loading,
            failed,
            presetActive,
            activeId: presetActive ? "" : activePetId,
            pets: pets.map((pet) => ({
              id: pet.id,
              name: pet.name,
              description: pet.description ?? "",
            })),
            deletingId,
            deleteFailedId,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; pet?: unknown }
            if (change.action === "select-preset") setActivePet(PRESET_PET_ID)
            else if (change.action === "select-pet" && typeof change.pet === "string") {
              setActivePet(change.pet)
            } else if (change.action === "retry") void reload()
            else if (change.action === "download" && typeof change.pet === "string") {
              const link = document.createElement("a")
              link.href = petsApi.petSheetUrl(change.pet)
              link.download = `${change.pet}.png`
              link.click()
            } else if (change.action === "confirm-delete" && typeof change.pet === "string") {
              const id = change.pet
              setDeletingId(id)
              setDeleteFailedId("")
              void remove(id)
                .catch(() => setDeleteFailedId(id))
                .finally(() => setDeletingId(""))
            }
            else if (change.action === "edit" && typeof change.pet === "string") {
              const pet = pets.find((entry) => entry.id === change.pet)
              if (pet) setEditing({ pet, trigger: document.activeElement as HTMLElement | null })
            }
          }}
        />
      </div>
      <div className="mx-auto w-full max-w-[768px] px-4 pb-4">
        <PetUpload />
        <PetCreation />
      </div>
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
