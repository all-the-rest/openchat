import type { Companion } from "@openchat/contracts"
import { useEffect, useId, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useLocation, useNavigate } from "react-router-dom"
import { useSessions } from "../chat/sessions"
import { CloseIcon, GlobeIcon, MessageIcon, PencilIcon, PhoneIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { PetSelectionDialog } from "./PetSelectionDialog"
import { companionPetState } from "./pet-state"
import { useCompanions } from "./useCompanions"

type ConfirmState = "menu" | "confirm"

/** Disabled actions stay in the tab order so their reason is announced. */
const UNAVAILABLE = "opacity-60 cursor-not-allowed"

/**
 * Popover menu anchored to a Companion row or to the Companion header's
 * profile trigger. Lifecycle actions come from the wave-1 BFF routes; there is
 * no restart button and no guessed state. Failed actions keep the menu open and
 * report the error without changing state.
 */
export function CompanionProfile({
  companion,
  onClose,
  panelID,
  align = "start",
  headerMode = false,
}: {
  companion: Companion
  onClose(): void
  /** Anchored panel id, also used as the trigger's `aria-controls`. */
  panelID?: string
  /** Header use centres the popover under the centred trigger. */
  align?: "start" | "center"
  /** Adds the header popover's pinned contact/browser rows. */
  headerMode?: boolean
}) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const sessions = useSessions()
  const { pause, resume, freeze, unfreeze, remove } = useCompanions()
  const titleID = useId()
  const generatedPanelID = useId()
  const callHintID = useId()
  const channelHintID = useId()
  const browserHintID = useId()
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
      if (target instanceof Element && target.closest("[data-companion-profile-trigger]")) return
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
      data-align={align}
      className={`absolute top-full z-40 mt-1 w-72 rounded-card border border-subtle bg-surface p-3 shadow-lg ${
        align === "center" ? "start-0 sm:start-1/2 sm:-translate-x-1/2" : "start-0"
      }`}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          // One layer at a time (#213): the delete confirmation returns to the
          // profile menu, a second Escape closes the popover.
          if (view === "confirm") setView("menu")
          else close()
          return
        }
        // Arrow keys walk the popover's controls; the pet dialog is portaled,
        // so its inputs are not inside the panel and keep their own keys.
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
        const active = event.target
        if (!(active instanceof HTMLElement) || !panelRef.current?.contains(active)) return
        const items = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>("button:not([disabled])"),
        )
        const index = items.indexOf(active)
        if (index === -1) return
        event.preventDefault()
        const next =
          event.key === "ArrowDown"
            ? (index + 1) % items.length
            : event.key === "ArrowUp"
              ? (index - 1 + items.length) % items.length
              : event.key === "Home"
                ? 0
                : items.length - 1
        items[next]?.focus()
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
              className="relative flex size-14 shrink-0 items-center justify-center rounded-row border border-subtle bg-app"
            >
              <CompanionPetSprite
                petID={companion.petID}
                state={companionPetState({ paused })}
                size={44}
              />
              <span
                aria-hidden="true"
                className="absolute -bottom-1 -end-1 flex size-5 items-center justify-center rounded-full border border-subtle bg-surface text-secondary"
              >
                <PencilIcon className="size-3" />
              </span>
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
          {headerMode ? (
            <div className="mt-3 flex flex-col gap-1 border-t border-subtle pt-2">
              {/* No last-active line: no backend reports activity time, and
                  updatedAt is a write time, not activity. */}
              <div className="flex gap-1">
                <button
                  type="button"
                  data-testid="companion-profile-call"
                  aria-disabled="true"
                  aria-describedby={callHintID}
                  className={`btn btn-ghost btn-sm min-w-0 flex-1 justify-start gap-2 pointer-coarse:min-h-11 ${UNAVAILABLE}`}
                >
                  <PhoneIcon className="size-4 shrink-0" />
                  <span className="truncate">{t("companion.header.call")}</span>
                </button>
                <button
                  type="button"
                  data-testid="companion-profile-channel"
                  aria-disabled="true"
                  aria-describedby={channelHintID}
                  className={`btn btn-ghost btn-sm min-w-0 flex-1 justify-start gap-2 pointer-coarse:min-h-11 ${UNAVAILABLE}`}
                >
                  <MessageIcon className="size-4 shrink-0" />
                  <span className="truncate">{t("companion.header.channel")}</span>
                </button>
              </div>
              <button
                type="button"
                data-testid="companion-profile-browser"
                aria-disabled="true"
                aria-describedby={browserHintID}
                className={`btn btn-ghost btn-sm justify-start gap-2 pointer-coarse:min-h-11 ${UNAVAILABLE}`}
              >
                <GlobeIcon className="size-4 shrink-0" />
                <span className="truncate">
                  {t("companion.header.browser", { name: companion.displayName })}
                </span>
              </button>
              <p id={callHintID} className="sr-only">
                {t("companion.header.callUnavailable")}
              </p>
              <p id={channelHintID} className="sr-only">
                {t("companion.header.channelUnavailable")}
              </p>
              <p id={browserHintID} className="sr-only">
                {t("companion.header.browserUnavailable")}
              </p>
            </div>
          ) : null}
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
