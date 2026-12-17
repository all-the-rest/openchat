import type { PetRecord } from "@openchat/contracts"
import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { usePets } from "../companion/usePets"
import { useT } from "../i18n/provider"

const NAME_MAX = 80
const DESCRIPTION_MAX = 500

/**
 * Manual metadata edit (#89 slice B): name and an optional description with a
 * live 500-character counter. Over-limit text keeps the save button disabled;
 * cancel and Escape close without writing, since the draft only lives here.
 */
export function PetEditDialog({
  pet,
  onClose,
  returnFocus,
}: {
  pet: PetRecord
  onClose(): void
  /** Element to focus after close; defaults to whatever was focused at mount. */
  returnFocus?: HTMLElement | null
}) {
  const t = useT()
  const { update } = usePets()
  const titleID = useId()
  const nameID = useId()
  const descriptionID = useId()
  const nameRef = useRef<HTMLInputElement>(null)
  const restoreTo = useRef<HTMLElement | null>(null)
  const [name, setName] = useState(pet.name)
  const [description, setDescription] = useState(pet.description ?? "")
  const [pending, setPending] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)

  useEffect(() => {
    // The row's menu item can unmount in the same commit, so the caller passes
    // the actions button explicitly; activeElement is only the fallback.
    restoreTo.current =
      returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    nameRef.current?.focus()
    return () => restoreTo.current?.focus()
  }, [returnFocus])

  const overLimit = description.length > DESCRIPTION_MAX
  const canSave = !overLimit && !pending

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    const trimmed = name.trim()
    if (trimmed.length === 0) {
      setNameError(t("pets.edit.nameRequired"))
      return
    }
    if (overLimit) return
    setNameError(null)
    setSaveFailed(false)
    setPending(true)
    try {
      await update(pet.id, { name: trimmed, description })
      onClose()
    } catch {
      setSaveFailed(true)
    } finally {
      setPending(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleID}
        data-testid="pet-edit-dialog"
        className="w-full max-w-sm rounded-card border border-subtle bg-surface p-5 shadow-lg"
      >
        <h2 id={titleID} className="mb-4 text-lg font-semibold">
          {t("pets.edit.title")}
        </h2>
        <form onSubmit={(event) => void submit(event)} noValidate>
          <label htmlFor={nameID} className="block text-sm font-medium">
            {t("pets.edit.name")}
          </label>
          <input
            id={nameID}
            ref={nameRef}
            data-testid="pet-edit-name"
            type="text"
            maxLength={NAME_MAX}
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              if (nameError) setNameError(null)
            }}
            className="mt-1 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm pointer-coarse:min-h-11"
          />
          {nameError ? (
            <p role="alert" data-testid="pet-edit-name-error" className="mt-1 text-xs text-error">
              {nameError}
            </p>
          ) : null}

          <label htmlFor={descriptionID} className="mt-4 block text-sm font-medium">
            {t("pets.edit.description")}
          </label>
          <textarea
            id={descriptionID}
            data-testid="pet-edit-description"
            rows={4}
            value={description}
            aria-describedby={`${descriptionID}-counter`}
            aria-invalid={overLimit}
            onChange={(event) => setDescription(event.target.value)}
            className="mt-1 w-full rounded-row border border-subtle bg-app px-2 py-1.5 text-sm"
          />
          <p
            id={`${descriptionID}-counter`}
            data-testid="pet-description-counter"
            className={`mt-1 text-xs ${overLimit ? "text-error" : "text-muted"}`}
          >
            {t("pets.edit.counter", { count: description.length })}
          </p>
          {overLimit ? (
            <p role="alert" data-testid="pet-description-error" className="mt-1 text-xs text-error">
              {t("pets.edit.overLimit")}
            </p>
          ) : null}

          {saveFailed ? (
            <p role="alert" data-testid="pet-edit-error" className="mt-4 text-sm text-error">
              {t("pets.edit.failed")}
            </p>
          ) : null}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={pending}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("pets.edit.cancel")}
            </button>
            <button
              type="submit"
              data-testid="pet-edit-save"
              disabled={!canSave}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {pending ? t("pets.edit.saving") : t("pets.edit.save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
