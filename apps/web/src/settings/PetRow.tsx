import type { PetRecord } from "@openchat/contracts"
import { useId, useRef, useState, type CSSProperties } from "react"
import { petsApi } from "../api/pets"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { PetSprite } from "../companion/PetSprite"

const ACTION =
  "rounded-row px-2 py-1 text-xs hover:bg-hover min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"

// Narrowest 252 pt copy column: 320 px viewport − 32 pt `SettingsLayout` `px-4`
// − 2 pt `PetRow` `border` − 16 pt `p-2` = 270 pt confirm box − 2 pt
// `border-error/40` − 16 pt confirm `p-2` = 252 pt. Mirrored in
// `pet_delete_confirm_copy.rs`: 18 title columns = 14.0 pt/col (> 9.75 pt em
// at 13 px `text-xs font-medium`), 24 body columns = 10.5 pt/col (> 9.75 pt
// em at 13 px `text-xs`).
const TITLE_COLUMNS = 18
const BODY_COLUMNS = 24
const TITLE_LINE = 17 // --text-xs--line-height: 1.0625rem
const BODY_LINE = 17
const BODY_MARGIN = 4 // mt-1
export const PET_DELETE_CONFIRM_COPY_MIN_SEAT = 38
export const PET_DELETE_CONFIRM_COPY_MAX_SEAT = 220

/** Exact canvas height mirrored by `host_seat` in `pet_delete_confirm_copy.rs`; null above the cap keeps visible DOM copy. */
export function petDeleteConfirmCopySeat(titleText: string, bodyText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = TITLE_LINE * lines(titleText, TITLE_COLUMNS) + BODY_MARGIN + BODY_LINE * lines(bodyText, BODY_COLUMNS)
  return required > PET_DELETE_CONFIRM_COPY_MAX_SEAT ? null : Math.max(PET_DELETE_CONFIRM_COPY_MIN_SEAT, required)
}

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

  const confirmTitle = t("pets.delete.confirmTitle")
  const confirmBody = t("pets.delete.confirmBody")
  const confirmSeat = confirming ? petDeleteConfirmCopySeat(confirmTitle, confirmBody) : null
  const confirmSeatStyle = confirmSeat === null
    ? undefined
    : { "--pet-delete-confirm-copy-seat": `${confirmSeat}px` } as CSSProperties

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
          className={`mt-2 rounded-row border border-error/40 p-2${confirmSeat === null ? "" : " relative"}`}
          style={confirmSeatStyle}
        >
          <p className="break-words text-xs font-medium">{confirmTitle}</p>
          <p className="mt-1 break-words text-xs text-muted">{confirmBody}</p>
          {/* Absolute insets are relative to the padding box, so inset-x-0
              top-0 starts 1 px inside the host border-error/40; +8 px covers
              p-2 top and stops before the alert and the mt-2 action row. */}
          {confirmSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[calc(var(--pet-delete-confirm-copy-seat)+8px)]"
            >
              <RuneSurface
                island="openchat-pet-delete-confirm-copy"
                props={{ titleText: confirmTitle, bodyText: confirmBody, seat: confirmSeat }}
                className="h-full w-full"
              />
            </div>
          )}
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
