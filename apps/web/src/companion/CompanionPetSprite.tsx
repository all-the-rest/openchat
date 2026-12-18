import { PetSprite, type PetSpriteProps } from "./PetSprite"
import { sheetForPet, spriteVersionForPet } from "./pet-state"
import { usePets } from "./usePets"

/**
 * A Companion's pet rendered from its stored `petID` (#89 slice C). The pets
 * inventory is resolved here rather than in the sidebar entry itself, so an
 * empty Companion list never fetches it; the shared store lets the profile
 * tile and the dialog reuse the one request.
 */
export function CompanionPetSprite({
  petID,
  ...props
}: { petID?: string } & Omit<PetSpriteProps, "sheet" | "spriteVersion">) {
  const { pets } = usePets()
  return (
    <PetSprite
      {...props}
      sheet={sheetForPet(petID, pets)}
      spriteVersion={spriteVersionForPet(petID, pets)}
    />
  )
}
