import { isPetCreationID, isPetSessionID } from "@openchat/contracts"
import { useId, useState } from "react"
import { Link } from "react-router-dom"
import { petsApi } from "../api/pets"
import { ApiError } from "../api/transport"
import { usePets } from "../companion/usePets"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"
import { scopedStorage } from "../storage/scope"

/**
 * "Create with the assistant" (#89, slice D): starts a host session whose
 * directory contains only this project skill, links to it, and imports the
 * sheet it saved. Generation never creates a pet - only the explicit import
 * below does, and the BFF decides the provenance from its own record.
 *
 * The pending ids survive a reload and the trip into the chat in
 * localStorage, so the import panel is still there when the owner returns.
 */
export const PET_CREATION_STORAGE_KEY = "openchat.petCreation"

const NAME_MAX = 80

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

export function PetCreation() {
  const t = useT()
  const { importSheet } = usePets()
  const nameID = useId()
  const [pending, setPending] = useState<PendingCreation | null>(readPending)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [imported, setImported] = useState<string | null>(null)
  const [dismissing, setDismissing] = useState(false)
  const [dismissError, setDismissError] = useState<string | null>(null)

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

  const runImport = async () => {
    if (!pending || importing) return
    const trimmed = name.trim()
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
      setName("")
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

  return (
    <section aria-label={t("pets.creation.title")} data-testid="pet-creation">
      <h3 className="text-sm font-semibold text-secondary">{t("pets.creation.title")}</h3>
      <p className="mt-1 text-sm text-muted">{t("pets.creation.description")}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="pet-creation-start"
          // One pending creation at a time: a second start would silently
          // replace the link to the first session.
          disabled={starting || pending !== null}
          onClick={() => void start()}
          className="btn btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {starting ? t("pets.creation.starting") : t("pets.creation.start")}
        </button>
      </div>
      {startError ? (
        <p role="alert" data-testid="pet-creation-error" className="mt-2 text-sm text-error">
          {startError}
        </p>
      ) : null}

      {pending ? (
        <div
          data-testid="pet-creation-pending"
          className="mt-3 rounded-card border border-subtle bg-surface p-3"
        >
          <p className="text-sm">{t("pets.creation.sessionHint")}</p>
          <Link
            to={`/c/${encodeURIComponent(pending.sessionID)}`}
            data-testid="pet-creation-open"
            className="mt-1 inline-block text-sm text-primary underline"
          >
            {t("pets.creation.openSession")}
          </Link>
          <div className="mt-3 flex flex-col gap-1">
            <label htmlFor={nameID} className="text-sm font-medium">
              {t("pets.creation.name")}
            </label>
            <input
              id={nameID}
              data-testid="pet-creation-name"
              type="text"
              maxLength={NAME_MAX}
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                if (importError) setImportError(null)
              }}
              className="w-full max-w-xs rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
            />
          </div>
          {importError ? (
            <p
              role="alert"
              data-testid="pet-creation-import-error"
              className="mt-2 text-sm text-error"
            >
              {importError}
            </p>
          ) : null}
          {dismissError ? (
            <p
              role="alert"
              data-testid="pet-creation-dismiss-error"
              className="mt-2 text-sm text-error"
            >
              {dismissError}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="pet-creation-import"
              disabled={importing || dismissing}
              onClick={() => void runImport()}
              className="btn btn-primary btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {importing ? t("pets.creation.importing") : t("pets.creation.import")}
            </button>
            <button
              type="button"
              data-testid="pet-creation-dismiss"
              disabled={importing || dismissing}
              onClick={() => void dismiss()}
              className="btn btn-ghost btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("pets.creation.dismiss")}
            </button>
          </div>
        </div>
      ) : null}

      {imported ? (
        <p role="status" data-testid="pet-creation-imported" className="mt-2 text-sm text-success">
          {t("pets.creation.imported", { name: imported })}
        </p>
      ) : null}
    </section>
  )
}
