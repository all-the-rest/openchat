import { Link } from "react-router-dom"
import { useId } from "react"
import { useT } from "../i18n/provider"
import { NAME_MAX, usePetCreation } from "./usePetCreation"

// Kept as a re-export: the storage key is part of this module's surface.
export { PET_CREATION_STORAGE_KEY } from "./usePetCreation"

/**
 * "Create with the assistant" (#89, slice D): starts a host session whose
 * directory contains only this project skill, links to it, and imports the
 * sheet it saved. Generation never creates a pet - only the explicit import
 * below does, and the BFF decides the provenance from its own record.
 *
 * The state and the round-trips live in `usePetCreation`; this view owns the
 * focus-free JSX.
 */
export function PetCreation() {
  const t = useT()
  const nameID = useId()
  const {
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
  } = usePetCreation()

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
              onChange={(event) => setName(event.target.value)}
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
