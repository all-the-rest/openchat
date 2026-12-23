import { useState } from "react"
import { isPetCreationID, isPetSessionID } from "@openchat/contracts"
import { petsApi } from "../api/pets"
import { ApiError } from "../api/transport"
import { usePets } from "../companion/usePets"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { scopedStorage } from "../storage/scope"

/**
 * "Create with the assistant" state (#89, slice D), shared by the React panel
 * and the Rune parity island: the pending session ids (persisted across a
 * reload and the trip into the chat), the start/import/dismiss round-trips and
 * the localized error copy. The views render the state and own their focus.
 *
 * A generation never creates a pet - only the explicit import does, and the
 * BFF decides the provenance from its own record.
 */

export const PET_CREATION_STORAGE_KEY = "openchat.petCreation"

export const NAME_MAX = 80

export interface PendingCreation {
  sessionID: string
  creationID: string
}

function readPending(): PendingCreation | null {
  try {
    const raw = scopedStorage.getItem(PET_CREATION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingCreation>
    // Stored values are untrusted input like any other: a tampered entry must
    // not become a request path or a link target.
    return isPetSessionID(parsed.sessionID) && isPetCreationID(parsed.creationID)
      ? { sessionID: parsed.sessionID, creationID: parsed.creationID }
      : null
  } catch {
    return null
  }
}

function persistPending(value: PendingCreation | null): void {
  try {
    if (value) scopedStorage.setItem(PET_CREATION_STORAGE_KEY, JSON.stringify(value))
    else scopedStorage.removeItem(PET_CREATION_STORAGE_KEY)
  } catch {
    // Best effort: the in-memory state still drives this mount.
  }
}

/** Fixed BFF codes map to localized copy; the raw server message never renders. */
function creationError(cause: unknown, t: (key: MessageKey) => string): string {
  if (cause instanceof ApiError) {
    if (cause.code === "unsupported") return t("pets.creation.unsupported")
    if (cause.code === "not_found") return t("pets.creation.noSheet")
    if (cause.code === "pet_limit") return t("pets.upload.limitReached")
    if (cause.code === "pet_storage_full") return t("pets.upload.storageFull")
    if (cause.code === "payload_too_large") return t("pets.upload.tooLarge")
    if (cause.code === "invalid_request") return t("pets.upload.invalidSheet")
  }
  return t("pets.creation.failed")
}

export interface PetCreationValue {
  pending: PendingCreation | null
  starting: boolean
  startError: string | null
  name: string
  importing: boolean
  importError: string | null
  imported: string | null
  dismissing: boolean
  dismissError: string | null
  setName(next: string): void
  start(): Promise<void>
  /** Imports the pending sheet; an island reports its own draft as `nextName`. */
  runImport(nextName?: string): Promise<void>
  dismiss(): Promise<void>
}

export function usePetCreation(): PetCreationValue {
  const t = useT()
  const { importSheet } = usePets()
  const [pending, setPending] = useState<PendingCreation | null>(readPending)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [name, setNameState] = useState("")
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [imported, setImported] = useState<string | null>(null)
  const [dismissing, setDismissing] = useState(false)
  const [dismissError, setDismissError] = useState<string | null>(null)

  const setName = (next: string) => {
    setNameState(next)
    if (importError) setImportError(null)
  }

  const start = async () => {
    if (starting) return
    setStarting(true)
    setStartError(null)
    setImported(null)
    try {
      const started = await petsApi.startCreationSession()
      const next = { sessionID: started.sessionID, creationID: started.creationID }
      persistPending(next)
      setPending(next)
      setDismissError(null)
    } catch (cause) {
      setStartError(creationError(cause, t))
    } finally {
      setStarting(false)
    }
  }

  const runImport = async (nextName?: string) => {
    if (!pending || importing) return
    const trimmed = (nextName ?? name).trim()
    if (trimmed.length === 0) {
      setImportError(t("pets.creation.nameRequired"))
      return
    }
    setImporting(true)
    setImportError(null)
    try {
      const record = await importSheet({
        creationID: pending.creationID,
        name: trimmed.slice(0, NAME_MAX),
      })
      persistPending(null)
      setPending(null)
      setNameState("")
      setImported(record.name)
      setDismissError(null)
    } catch (cause) {
      setImportError(creationError(cause, t))
    } finally {
      setImporting(false)
    }
  }

  const dismiss = async () => {
    if (!pending || dismissing) return
    setDismissing(true)
    setDismissError(null)
    try {
      await petsApi.dismissCreationSession(pending.creationID)
      persistPending(null)
      setPending(null)
      setImportError(null)
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "not_found") {
        // The server copy is already gone (dismissed elsewhere): the stale
        // local entry must not become impossible to remove.
        persistPending(null)
        setPending(null)
        setImportError(null)
      } else {
        // Keep the panel: the server copy still exists and can be retried.
        setDismissError(t("pets.creation.dismissFailed"))
      }
    } finally {
      setDismissing(false)
    }
  }

  return {
    pending,
    starting,
    startError,
    name,
    importing,
    importError,
    imported,
    dismissing,
    dismissError,
    setName,
    start,
    runImport,
    dismiss,
  }
}
