import type { PetCreate, PetImport, PetRecord, PetUpdate } from "@openchat/contracts"
import { useSyncExternalStore } from "react"
import { petsApi } from "../api/pets"
import { DEFAULT_PET_SHEET, PRESET_PET_ID } from "./pet-state"
import { scopedStorage } from "../storage/scope"

/**
 * Mirrors the BFF's `DEFAULT_MAX_PETS_PER_USER`. The BFF stays authoritative:
 * a deployment with a lower configured cap answers 409 `pet_limit`, which the
 * upload surface shows inline. This value only pre-hides a doomed request.
 */
export const PET_CAP = 20

/** The one cleared preset; its sheet ships with the app. */
export const PRESET_PET_SHEET = DEFAULT_PET_SHEET

/** Browser-local default pet for the settings page; Companions use their stored petID. */
export const ACTIVE_PET_STORAGE_KEY = "openchat.activePet"

function readActivePet(): string {
  try {
    return scopedStorage.getItem(ACTIVE_PET_STORAGE_KEY) ?? PRESET_PET_ID
  } catch {
    return PRESET_PET_ID
  }
}

function persistActivePet(id: string): void {
  try {
    scopedStorage.setItem(ACTIVE_PET_STORAGE_KEY, id)
  } catch {
    // Persisting is best effort; the in-memory choice still applies.
  }
}

export interface PetsState {
  pets: PetRecord[]
  loading: boolean
  failed: boolean
  activePetId: string
}

const empty = (): PetsState => ({
  pets: [],
  loading: true,
  failed: false,
  activePetId: readActivePet(),
})
let state: PetsState = empty()
const listeners = new Set<() => void>()
let generation = 0
let inFlight: Promise<void> | null = null

function publish(next: PetsState): void {
  state = next
  for (const listener of listeners) listener()
}

function load(): Promise<void> {
  if (inFlight) return inFlight
  const seen = generation
  publish({ ...state, loading: true })
  inFlight = (async () => {
    try {
      // Partial client mocks in isolated component tests have no list
      // endpoint; that is an honest empty inventory, not a fake pet.
      const pets = typeof petsApi.listPets === "function" ? await petsApi.listPets() : []
      if (seen !== generation) return
      const known = pets.some((pet) => pet.id === state.activePetId)
      const activePetId =
        state.activePetId === PRESET_PET_ID || known ? state.activePetId : PRESET_PET_ID
      if (activePetId !== state.activePetId) persistActivePet(activePetId)
      publish({ pets, loading: false, failed: false, activePetId })
    } catch {
      if (seen === generation) {
        publish({ ...state, pets: [], loading: false, failed: true })
      }
    } finally {
      if (seen === generation) inFlight = null
    }
  })()
  return inFlight
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) void load()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      // Reset between unmounted consumers/tests; a stale in-flight answer is
      // discarded by its generation instead of leaking into the next mount.
      generation += 1
      inFlight = null
      state = empty()
    }
  }
}

const snapshot = (): PetsState => state

function setActivePet(id: string): void {
  persistActivePet(id)
  publish({ ...state, activePetId: id })
}

/**
 * Re-read after a write. A plain `load()` would reuse an answer that started
 * before the write and could miss the just-stored row, so the generation is
 * advanced first: the older answer is discarded, the new one is authoritative.
 */
function refresh(): Promise<void> {
  generation += 1
  inFlight = null
  return load()
}

/** Writes never insert an optimistic row: the list is re-read from the BFF. */
async function upload(file: Blob, input: PetCreate): Promise<PetRecord> {
  const created = await petsApi.uploadPet(file, input)
  await refresh()
  return created
}

async function update(id: string, patch: PetUpdate): Promise<PetRecord> {
  const updated = await petsApi.updatePet(id, patch)
  await refresh()
  return updated
}

/** Import of a pet-creation session's sheet; the BFF keeps the provenance. */
async function importSheet(input: PetImport): Promise<PetRecord> {
  const created = await petsApi.importPet(input)
  await refresh()
  return created
}

async function remove(id: string): Promise<void> {
  await petsApi.deletePet(id)
  if (state.activePetId === id) setActivePet(PRESET_PET_ID)
  await refresh()
}

export interface PetsValue extends PetsState {
  reload(): Promise<void>
  setActivePet(id: string): void
  upload(file: Blob, input: PetCreate): Promise<PetRecord>
  update(id: string, patch: PetUpdate): Promise<PetRecord>
  importSheet(input: PetImport): Promise<PetRecord>
  remove(id: string): Promise<void>
}

/**
 * One shared store for the settings page and later Companion dialogs: one
 * fetch on first mount, one authoritative re-read after a write. No provider
 * is needed, so the existing shell and its tests keep working unchanged.
 */
export function usePets(): PetsValue {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot)
  return {
    ...current,
    reload: load,
    setActivePet,
    upload,
    update,
    importSheet,
    remove,
  }
}
