import type { Companion } from "@openchat/contracts"
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import { createPortal } from "react-dom"
import { useSessions } from "../chat/sessions"
import {
  ActivityIcon,
  GlobeIcon,
  MoreIcon,
  PauseIcon,
  PhoneIcon,
  PlayIcon,
  SlidersIcon,
} from "../components/icons"
import { useT } from "../i18n/provider"
import { CompanionPetSprite } from "./CompanionPetSprite"
import { CompanionProfile } from "./CompanionProfile"
import { PetSelectionDialog } from "./PetSelectionDialog"
import { useCompanions } from "./useCompanions"

/** ≈36 px desktop, with the spec 09 coarse-pointer 44 px target kept. */
const ICON_BUTTON = "btn btn-ghost btn-sm btn-square pointer-coarse:min-h-11 pointer-coarse:min-w-11"
/** Disabled actions stay focusable so their explanation is announced; the
 * muted icon color marks the state without stacking opacity on the button. */
const UNAVAILABLE = "cursor-not-allowed"
const MENU_ITEM = [
  "flex w-full items-center gap-2 rounded-row px-2 py-1.5 text-start text-sm pointer-coarse:min-h-11",
  "text-secondary focus-visible:bg-hover",
].join(" ")
const MENU_ITEM_ENABLED = "hover:bg-hover"
const MENU_ITEM_DISABLED = "opacity-60 cursor-not-allowed"

type Panel = "profile" | "more" | null

/**
 * The Companion conversation's header cluster (spec 02 OBS-051/052): the
 * centred profile trigger and four named icon actions. Controls without a
 * backend stay visible, dimmed and explained; nothing dead looks clickable.
 * The profile popover is the shipped `CompanionProfile`, not a second copy.
 */
export function CompanionHeader({ companion }: { companion: Companion }) {
  const t = useT()
  const sessions = useSessions()
  const { pause, resume } = useCompanions()
  const [panel, setPanel] = useState<Panel>(null)
  const [petDialog, setPetDialog] = useState(false)
  const [pauseWorking, setPauseWorking] = useState(false)
  const [pauseFailed, setPauseFailed] = useState(false)
  // Mirrors for the document listeners and the async completion: they must see
  // the current values without re-subscribing or closing a menu the owner left.
  const pauseWorkingRef = useRef(pauseWorking)
  pauseWorkingRef.current = pauseWorking

  const moreTriggerRef = useRef<HTMLButtonElement>(null)
  const morePanelRef = useRef<HTMLDivElement>(null)
  // Invalidates a pending pause's late error/focus when the menu was closed.
  const menuEpoch = useRef(0)
  const profilePanelID = useId()
  const morePanelID = useId()
  const callHintID = useId()
  const activityHintID = useId()
  const browserHintID = useId()

  const paused = sessions.sessions.some(
    (entry) => entry.id === companion.sessionID && entry.paused,
  )

  const closeMore = (restoreFocus: boolean) => {
    menuEpoch.current += 1
    setPanel((current) => (current === "more" ? null : current))
    setPauseFailed(false)
    if (restoreFocus) moreTriggerRef.current?.focus()
  }

  // The more menu behaves like the app bar menu: outside pointerdown closes it,
  // Escape always returns focus to its trigger, and opening focuses the first
  // enabled item so arrow keys start from a known place. Like the profile, an
  // outside press never interrupts a pending pause.
  useEffect(() => {
    if (panel !== "more") return
    morePanelRef.current
      ?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
      ?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (pauseWorkingRef.current || !(target instanceof Node)) return
      if (morePanelRef.current?.contains(target) || moreTriggerRef.current?.contains(target)) return
      closeMore(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || pauseWorkingRef.current) return
      event.preventDefault()
      closeMore(true)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
    // closeMore only reads refs and the state setter, so it needs no dependency.
  }, [panel])

  const onMoreKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return
    const items = Array.from(
      morePanelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    )
    const active = document.activeElement
    if (items.length === 0 || !(active instanceof HTMLElement)) return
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
  }

  const togglePause = async () => {
    if (pauseWorking) return
    const epoch = menuEpoch.current
    setPauseWorking(true)
    setPauseFailed(false)
    try {
      if (paused) await resume(companion.id)
      else await pause(companion.id)
      await sessions.refresh()
      if (morePanelRef.current) {
        // The owner may have moved focus elsewhere (the composer, another
        // control) while the request ran: close the menu but only hand focus
        // back to the trigger when it was still inside the menu.
        const focusInMenu = morePanelRef.current.contains(document.activeElement)
        setPanel(null)
        if (focusInMenu) moreTriggerRef.current?.focus()
      }
    } catch {
      // A menu closed meanwhile (trigger, outside press, navigation) keeps its
      // cleared error; only the still-open menu shows this attempt's failure.
      if (epoch === menuEpoch.current) setPauseFailed(true)
    } finally {
      setPauseWorking(false)
    }
  }

  const openProfileFromMenu = () => {
    // Move focus before the menu unmounts, so the profile's own focus restore
    // lands on the more trigger instead of <body>. Closing the menu also
    // invalidates a pending pause's late error.
    closeMore(false)
    moreTriggerRef.current?.focus()
    setPanel("profile")
  }

  return (
    <>
      <h1 className="sr-only">{companion.displayName}</h1>
      <div
        data-testid="companion-header"
        className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 [--companion-actions:10rem] pointer-coarse:[--companion-actions:12.5rem] sm:grid-cols-[var(--companion-actions)_minmax(0,1fr)_var(--companion-actions)]"
      >
        {/* At sm+ both side seats reserve the action cluster width, so the
            trigger is truly centred and the icons can never overlap it. Below
            sm the trigger takes the first column and truncates; at 320 px a
            centred trigger and four 44 px targets cannot coexist. */}
        <span aria-hidden="true" className="hidden sm:block" />

        <div className="relative min-w-0">
          <button
            type="button"
            data-testid="companion-header-profile"
            data-companion-profile-trigger=""
            aria-haspopup="dialog"
            aria-expanded={panel === "profile"}
            aria-controls={panel === "profile" ? profilePanelID : undefined}
            title={t("companion.header.profile")}
            onClick={() => setPanel((current) => (current === "profile" ? null : "profile"))}
            className="me-auto flex min-w-0 max-w-full items-center gap-2 rounded-row px-2 py-1 text-sm font-medium hover:bg-hover pointer-coarse:min-h-11 sm:mx-auto"
          >
            <CompanionPetSprite petID={companion.petID} state="idle" size={22} />
            <span className="truncate">{companion.displayName}</span>
          </button>
          {panel === "profile" ? (
            <CompanionProfile
              companion={companion}
              panelID={profilePanelID}
              align="center"
              headerMode
              onClose={() => setPanel(null)}
            />
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-1">
          <button
            type="button"
            data-testid="companion-header-call"
            aria-label={t("companion.header.call")}
            aria-disabled="true"
            aria-describedby={callHintID}
            title={t("companion.header.callUnavailable")}
            className={`${ICON_BUTTON} ${UNAVAILABLE}`}
          >
            <PhoneIcon className="size-4 text-muted" />
          </button>
          <button
            type="button"
            data-testid="companion-header-activity"
            aria-label={t("companion.header.activity")}
            aria-disabled="true"
            aria-describedby={activityHintID}
            title={t("companion.header.activityUnavailable")}
            className={`${ICON_BUTTON} ${UNAVAILABLE}`}
          >
            <ActivityIcon className="size-4 text-muted" />
          </button>
          <button
            type="button"
            data-testid="companion-header-customise"
            aria-label={t("companion.customise.title")}
            title={t("companion.customise.title")}
            onClick={() => setPetDialog(true)}
            className={ICON_BUTTON}
          >
            <SlidersIcon className="size-4" />
          </button>
          <div className="relative">
            <button
              ref={moreTriggerRef}
              type="button"
              data-testid="companion-header-more"
              aria-haspopup="menu"
              aria-expanded={panel === "more"}
              aria-controls={panel === "more" ? morePanelID : undefined}
              aria-label={t("companion.header.more")}
              title={t("companion.header.more")}
              onClick={() => (panel === "more" ? closeMore(false) : setPanel("more"))}
              className={ICON_BUTTON}
            >
              <MoreIcon className="size-4" />
            </button>
            {panel === "more" ? (
              <div
                ref={morePanelRef}
                id={morePanelID}
                role="menu"
                aria-label={t("companion.header.menuLabel")}
                data-testid="companion-more-menu"
                onKeyDown={onMoreKeyDown}
                className="absolute end-0 top-full z-40 mt-1 w-64 rounded-row border border-subtle bg-elevated p-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="companion-more-browser"
                  aria-disabled="true"
                  aria-describedby={browserHintID}
                  className={`${MENU_ITEM} ${MENU_ITEM_DISABLED}`}
                >
                  <GlobeIcon className="size-4 shrink-0" />
                  {t("companion.header.browser", { name: companion.displayName })}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="companion-more-profile"
                  onClick={openProfileFromMenu}
                  className={`${MENU_ITEM} ${MENU_ITEM_ENABLED}`}
                >
                  <SlidersIcon className="size-4 shrink-0" />
                  {t("companion.header.profile")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="companion-more-pause"
                  aria-busy={pauseWorking || undefined}
                  onClick={() => void togglePause()}
                  className={`${MENU_ITEM} ${MENU_ITEM_ENABLED}`}
                >
                  {paused ? (
                    <PlayIcon className="size-4 shrink-0" />
                  ) : (
                    <PauseIcon className="size-4 shrink-0" />
                  )}
                  {paused
                    ? t("companion.profile.resume", { name: companion.displayName })
                    : t("companion.profile.pause", { name: companion.displayName })}
                </button>
                {pauseFailed ? (
                  <p role="alert" data-testid="companion-more-error" className="px-2 pb-1 text-xs text-error">
                    {t("companion.profile.actionFailed")}
                  </p>
                ) : null}
                <p id={browserHintID} className="sr-only">
                  {t("companion.header.browserUnavailable")}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <p id={callHintID} className="sr-only">
        {t("companion.header.callUnavailable")}
      </p>
      <p id={activityHintID} className="sr-only">
        {t("companion.header.activityUnavailable")}
      </p>

      {petDialog
        ? createPortal(
            <PetSelectionDialog companion={companion} onClose={() => setPetDialog(false)} />,
            document.body,
          )
        : null}
    </>
  )
}
