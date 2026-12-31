import type { Companion, CompanionCreate, CompanionUpdate } from "@openchat/contracts"
import { useSyncExternalStore } from "react"
import { api } from "../api/client"

/**
 * Mirrors the BFF's `DEFAULT_MAX_COMPANIONS_PER_USER` so the create action can
 * hide before a doomed request. The BFF stays authoritative: a deployment with
 * a lower configured cap answers 409 `companion_limit`, which the create dialog
 * shows inline. This value is not a fetched capability and is never presented
 * as one.
 */
export const COMPANION_CAP = 20

export interface CompanionState {
  companions: Companion[]
  loading: boolean
  failed: boolean
}

const empty = (): CompanionState => ({ companions: [], loading: true, failed: false })
let state: CompanionState = empty()
const listeners = new Set<() => void>()
let generation = 0
let inFlight: Promise<void> | null = null

function publish(next: CompanionState): void {
  state = next
  for (const listener of listeners) listener()
}

function load(): Promise<void> {
  if (inFlight) return inFlight
  const seen = generation
  publish({ ...state, loading: true })
  inFlight = (async () => {
    try {
      // Partial client mocks in isolated component tests simply have no list
      // endpoint; that is an honest empty inventory, not a fake Companion.
      const list =
        typeof api.listCompanions === "function" ? await api.listCompanions() : []
      if (seen === generation) publish({ companions: list, loading: false, failed: false })
    } catch {
      if (seen === generation) publish({ companions: [], loading: false, failed: true })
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

const snapshot = (): CompanionState => state

function replace(updated: Companion): void {
  if (!state.companions.some((entry) => entry.id === updated.id)) {
    void load()
    return
  }
  publish({
    ...state,
    companions: state.companions.map((entry) => (entry.id === updated.id ? updated : entry)),
  })
}

/** Writes never insert an optimistic row: the list is re-read from the BFF. */
async function create(input: CompanionCreate): Promise<Companion> {
  const created = await api.createCompanion(input)
  await load()
  return created
}

async function remove(id: string): Promise<void> {
  await api.deleteCompanion(id)
  await load()
}

/**
 * Patch one Companion. Nothing is published before the BFF answers, so a
 * failed update leaves the shared list exactly as it was.
 */
async function update(id: string, patch: CompanionUpdate): Promise<Companion> {
  const updated = await api.updateCompanion(id, patch)
  replace(updated)
  return updated
}

async function pause(id: string): Promise<void> {
  await api.pauseCompanion(id)
}

async function resume(id: string): Promise<void> {
  await api.resumeCompanion(id)
}

async function freeze(id: string): Promise<Companion> {
  const updated = await api.freezeCompanion(id)
  replace(updated)
  return updated
}

async function unfreeze(id: string): Promise<Companion> {
  const updated = await api.unfreezeCompanion(id)
  replace(updated)
  return updated
}

export interface CompanionsValue extends CompanionState {
  reload(): Promise<void>
  create(input: CompanionCreate): Promise<Companion>
  update(id: string, patch: CompanionUpdate): Promise<Companion>
  remove(id: string): Promise<void>
  pause(id: string): Promise<void>
  resume(id: string): Promise<void>
  freeze(id: string): Promise<Companion>
  unfreeze(id: string): Promise<Companion>
}

/**
 * One shared store for the sidebar rows and the conversation route: one fetch
 * on first mount, one authoritative re-read after a write. No provider is
 * needed, so the existing shell and its tests keep working unchanged.
 */
export function useCompanions(): CompanionsValue {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot)
  return {
    ...current,
    reload: load,
    create,
    update,
    remove,
    pause,
    resume,
    freeze,
    unfreeze,
  }
}
