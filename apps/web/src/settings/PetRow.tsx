import type { PetRecord } from "@openchat/contracts"
import { useId, useRef, useState } from "react"
import { petsApi } from "../api/pets"
import { useT } from "../i18n/provider"
import { PetSprite } from "../companion/PetSprite"

const ACTION =
  "rounded-row px-2 py-1 text-xs hover:bg-hover min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"

/**
 * One owner pet as a radio row (#89 slice B): selecting marks the active pet
 * with a border colour only, so nothing shifts; the trailing actions carry
 * edit, the BFF sheet download and the confirmed delete. No share action is
 * rendered: no sharing backend exists.
 */
export function PetRow({
  pet,
  active,
  onSelect,
  onEdit,
  onDelete,
}: {
  pet: PetRecord
  active: boolean
  onSelect(id: string): void
  onEdit(pet: PetRecord, trigger: HTMLElement | null): void
  onDelete(id: string): Promise<void>
}) {
  const t = useT()
  const radioID = useId()
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteFailed, setDeleteFailed] = useState(false)
  const actionsRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const startConfirm = () => {
    setMenuOpen(false)
    setDeleteFailed(false)
    setConfirming(true)
  }

  const cancelConfirm = () => {
    setConfirming(false)
    actionsRef.current?.focus()
  }

  const runDelete = async () => {
    setDeleting(true)
    try {
      await onDelete(pet.id)
    } catch {
      setDeleteFailed(true)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <li
      data-testid="pet-row"
      data-pet-id={pet.id}
      data-active={active ? "true" : "false"}
      className={`rounded-card border bg-surface p-2 text-sm ${
        active ? "border-primary" : "border-subtle"
      }`}
    >
      <div className="flex items-start gap-2">
        <input
          id={radioID}
          type="radio"
          name="active-pet"
          data-testid="pet-radio"
          checked={active}
          onChange={() => onSelect(pet.id)}
          className="mt-1 accent-primary"
        />
        <label htmlFor={radioID} className="flex min-w-0 flex-1 items-center gap-3">
          <PetSprite
            sheet={petsApi.petSheetUrl(pet.id)}
            state="idle"
            size={40}
            spriteVersion={pet.atlas.version}
            className="shrink-0"
          />
          <span className="min-w-0">
            <span className="block truncate font-medium">{pet.name}</span>
            {pet.description ? (
              <span className="block truncate text-xs text-muted">{pet.description}</span>
            ) : null}
          </span>
        </label>
        <button
          ref={actionsRef}
          type="button"
          data-testid="pet-actions"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={t("pets.row.actions", { name: pet.name })}
          onClick={() => setMenuOpen((open) => !open)}
          className={`${ACTION} shrink-0`}
        >
          ⋯
        </button>
      </div>

      {menuOpen ? (
        <div
          role="menu"
          aria-label={t("pets.row.menu")}
          data-testid="pet-menu"
          className="mt-1 flex flex-wrap justify-end gap-1 border-t border-subtle pt-1"
          onBlur={(event) => {
            // Close when focus leaves the menu (outside click or tab-away),
            // not only on Escape. The toggle button itself is excluded: its
            // click would otherwise close and immediately reopen the menu.
            if (event.relatedTarget === actionsRef.current) return
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setMenuOpen(false)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setMenuOpen(false)
              actionsRef.current?.focus()
            }
          }}
        >
          <button
            type="button"
            role="menuitem"
            data-testid="pet-menu-edit"
            onClick={() => {
              setMenuOpen(false)
              onEdit(pet, actionsRef.current)
            }}
            className={ACTION}
          >
            {t("pets.row.edit")}
          </button>
          <a
            role="menuitem"
            data-testid="pet-menu-download"
            href={petsApi.petSheetUrl(pet.id)}
            download={`${pet.name}.png`}
            className={ACTION}
          >
            {t("pets.row.download")}
          </a>
          <button
            type="button"
            role="menuitem"
            data-testid="pet-menu-delete"
            onClick={startConfirm}
            className={ACTION}
          >
            {t("pets.row.delete")}
          </button>
        </div>
      ) : null}

      {confirming ? (
        <div
          data-testid="pet-delete-confirm"
          className="mt-2 rounded-row border border-error/40 p-2"
        >
          <p className="text-xs font-medium">{t("pets.delete.confirmTitle")}</p>
          <p className="mt-1 text-xs text-muted">{t("pets.delete.confirmBody")}</p>
          {deleteFailed ? (
            <p role="alert" data-testid="pet-delete-error" className="mt-1 text-xs text-error">
              {t("pets.delete.failed")}
            </p>
          ) : null}
          <div className="mt-2 flex gap-2">
            <button
              ref={cancelRef}
              type="button"
              data-testid="pet-delete-cancel"
              autoFocus
              disabled={deleting}
              onClick={cancelConfirm}
              className={ACTION}
            >
              {t("pets.delete.cancel")}
            </button>
            <button
              type="button"
              data-testid="pet-delete-confirm-button"
              disabled={deleting}
              onClick={() => void runDelete()}
              className="btn btn-error btn-xs pointer-coarse:min-h-11"
            >
              {deleting ? t("pets.delete.deleting") : t("pets.delete.confirm")}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  )
}
