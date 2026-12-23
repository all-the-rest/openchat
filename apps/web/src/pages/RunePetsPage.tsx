import { useState } from "react"
import { petsApi } from "../api/pets"
import { PRESET_PET_ID } from "../companion/pet-state"
import { usePets } from "../companion/usePets"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Pets sub-view (#165). The pet store
 * stays in React (`usePets`); the island renders the choice list and the row
 * action menu (edit/download intents, the confirmed delete) and reports
 * intents back. Upload, creation and the edit dialog stay React-owned, so
 * `/settings/pets` keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RunePetsPage() {
  const { pets, loading, failed, activePetId, setActivePet, reload, remove } = usePets()
  const presetActive = activePetId === PRESET_PET_ID
  const [deletingId, setDeletingId] = useState("")
  const [deleteFailedId, setDeleteFailedId] = useState("")

  return (
    <div data-testid="rune-pets" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
            // `edit` has no target on this dev route: the edit dialog is a
            // page-level modal that belongs to the shell migration.
          }}
        />
      </div>
    </div>
  )
}
