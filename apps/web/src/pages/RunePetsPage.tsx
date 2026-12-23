import { PRESET_PET_ID } from "../companion/pet-state"
import { usePets } from "../companion/usePets"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Pets sub-view (#165). The pet store
 * stays in React (`usePets`); the island renders the choice list and reports
 * selection/retry intents back. Upload, creation, the row action menu and the
 * edit dialog stay React-owned, so `/settings/pets` keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RunePetsPage() {
  const { pets, loading, failed, activePetId, setActivePet, reload } = usePets()
  const presetActive = activePetId === PRESET_PET_ID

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
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; pet?: unknown }
            if (change.action === "select-preset") setActivePet(PRESET_PET_ID)
            else if (change.action === "select-pet" && typeof change.pet === "string") {
              setActivePet(change.pet)
            } else if (change.action === "retry") void reload()
          }}
        />
      </div>
    </div>
  )
}
