import type { Companion } from "@openchat/contracts"
import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useLocation, useNavigate } from "react-router-dom"
import { useSessions } from "../chat/sessions"
import { CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { PetSelectionDialog } from "./PetSelectionDialog"
import { companionPetState } from "./pet-state"
import { useCompanions } from "./useCompanions"

type ConfirmState = "menu" | "confirm"

/**
 * Popover menu anchored to a Companion row. Lifecycle actions come from the
 * wave-1 BFF routes; there is no restart button and no guessed state. Failed
 * actions keep the menu open and report the error without changing state.
 */
export function CompanionProfile({
  companion,
  onClose,
  panelID,
}: {
  companion: Companion
  onClose(): void
  /** Anchored panel id, also used as the trigger's `aria-controls`. */
  panelID?: string
}) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const sessions = useSessions()
  const { pause, resume, freeze, unfreeze, remove } = useCompanions()
  const titleID = useId()
  const generatedPanelID = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const previousView = useRef<ConfirmState>("menu")
  const [view, setView] = useState<ConfirmState>("menu")
  const [petDialog, setPetDialog] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const workingRef = useRef(working)
  workingRef.current = working
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const paused = sessions.sessions.some(
    (entry) => entry.id === companion.sessionID && entry.paused,
  )
  const frozen = (companion.frozenScheduleIDs?.length ?? 0) > 0

  useEffect(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    panelRef.current?.querySelector<HTMLElement>("button")?.focus()
    return () => returnFocus.current?.focus()
  }, [])

  // The delete trigger unmounts when the confirmation replaces the menu, so
  // focus must move explicitly and return to it when the owner cancels.
  useEffect(() => {
    if (view === "confirm") cancelRef.current?.focus()
    else if (previousView.current === "confirm") deleteRef.current?.focus()
    previousView.current = view
  }, [view])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (workingRef.current || !(target instanceof Node)) return
      if (panelRef.current?.contains(target)) return
      // Any row's trigger owns its own toggle; treating it as an outside press
      // would close and immediately reopen the popover with several rows.
      if (target instanceof Element && target.closest('[data-testid="companion-profile-trigger"]')) return
      // The pet dialog is portaled to the body, so its presses are outside the
      // popover's DOM subtree but must not close the profile behind it.
      if (target instanceof Element && target.closest("[data-pet-dialog]")) return
      onCloseRef.current()
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [])

  const run = async (action: "pause" | "resume" | "freeze" | "unfreeze") => {
    if (working) return
    setWorking(true)
    setError(null)
    try {
      if (action === "pause") await pause(companion.id)
      else if (action === "resume") await resume(companion.id)
      else if (action === "freeze") await freeze(companion.id)
      else await unfreeze(companion.id)
      await sessions.refresh()
    } catch {
      setError(t("companion.profile.actionFailed"))
    } finally {
      setWorking(false)
    }
  }

  const deleteCompanion = async () => {
    if (working) return
    setWorking(true)
    setError(null)
    try {
      await remove(companion.id)
      await sessions.refresh()
      onClose()
      if (location.pathname === `/agent/${companion.id}`) navigate("/", { replace: true })
    } catch {
      setError(t("companion.delete.failed"))
      setWorking(false)
    }
  }

  const close = () => {
    if (working) return
    onClose()
  }

  return (
    <div
      ref={panelRef}
      id={panelID ?? generatedPanelID}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleID}
      data-testid="companion-profile"
      className="absolute start-0 top-full z-40 mt-1 w-72 rounded-card border border-subtle bg-surface p-3 shadow-lg"
      onKeyDown={(event) => {
        if (event.key === "Escape") close()
      }}
    >
      {view === "menu" ? (
        <>
          <div className="flex items-center gap-3">
            <button
              type="button"
              data-testid="companion-profile-pet"
              aria-label={t("companion.profile.petTile")}
              onClick={() => setPetDialog(true)}
              className="flex size-14 shrink-0 items-center justify-center rounded-row border border-subtle bg-app"
            >
              <CompanionPetSprite
                petID={companion.petID}
                state={companionPetState({ paused })}
                size={44}
              />
            </button>
            <div className="min-w-0 flex-1">
              <h3 id={titleID} className="truncate text-sm font-semibold">
                <button
                  type="button"
                  data-testid="companion-profile-name"
                  onClick={() => setPetDialog(true)}
                  className="max-w-full truncate text-start hover:underline"
                >
                  {companion.displayName}
                </button>
              </h3>
              <p className="truncate text-xs text-muted">
                {t("companion.profile.conversation", { name: companion.displayName })}
              </p>
              <div className="flex gap-1">
                {paused ? <span className="badge badge-ghost badge-xs">{t("companion.profile.paused")}</span> : null}
                {frozen ? <span className="badge badge-ghost badge-xs">{t("companion.profile.frozen")}</span> : null}
              </div>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={t("companion.profile.close")}
              className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-1">
            <button
              type="button"
              data-testid="companion-profile-pause"
              disabled={working}
              onClick={() => void run(paused ? "resume" : "pause")}
              className="btn btn-ghost btn-sm justify-start pointer-coarse:min-h-11"
            >
              {paused
                ? t("companion.profile.resume", { name: companion.displayName })
                : t("companion.profile.pause", { name: companion.displayName })}
            </button>
            <button
              type="button"
              data-testid="companion-profile-freeze"
              disabled={working}
              onClick={() => void run(frozen ? "unfreeze" : "freeze")}
              className="btn btn-ghost btn-sm justify-start pointer-coarse:min-h-11"
            >
              {frozen
                ? t("companion.profile.unfreeze", { name: companion.displayName })
                : t("companion.profile.freeze", { name: companion.displayName })}
            </button>
            <button
              ref={deleteRef}
              type="button"
              data-testid="companion-profile-delete"
              disabled={working}
              onClick={() => setView("confirm")}
              className="btn btn-ghost btn-sm justify-start text-error pointer-coarse:min-h-11"
            >
              {t("companion.profile.delete", { name: companion.displayName })}
            </button>
          </div>
          {working ? <p className="mt-2 text-xs text-muted">{t("companion.profile.working")}</p> : null}
          {error ? (
            <p role="alert" data-testid="companion-profile-error" className="mt-2 text-xs text-error">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <div data-testid="companion-delete-confirm-panel">
          <h3 id={titleID} className="text-sm font-semibold text-error">
            {t("companion.delete.title")}
          </h3>
          <p className="mt-2 text-xs">
            {t("companion.profile.conversation", { name: companion.displayName })}
          </p>
          <p className="mt-1 text-xs">{t("companion.delete.body")}</p>
          <p className="mt-1 text-xs">
            {t("companion.delete.automations", {
              count: companion.frozenScheduleIDs?.length ?? 0,
            })}
          </p>
          {error ? (
            <p role="alert" data-testid="companion-profile-error" className="mt-2 text-xs text-error">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              disabled={working}
              onClick={() => setView("menu")}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.delete.cancel")}
            </button>
            <button
              type="button"
              data-testid="companion-delete-confirm"
              disabled={working}
              onClick={() => void deleteCompanion()}
              className="btn btn-error btn-sm pointer-coarse:min-h-11"
            >
              {t("companion.delete.confirm")}
            </button>
          </div>
        </div>
      )}
      {petDialog
        ? createPortal(
            <PetSelectionDialog companion={companion} onClose={() => setPetDialog(false)} />,
            document.body,
          )
        : null}
    </div>
  )
}
