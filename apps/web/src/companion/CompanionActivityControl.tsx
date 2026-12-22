import type { Companion, SessionInfo } from "@openchat/contracts"
import { useEffect, useId, useRef, useState } from "react"
import { ActivityList } from "../tasks/ActivityList"
import { ActivityIcon, CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { scopeCompanionJobs } from "./activity-scope"
import { useCompanionActivity } from "./useCompanionActivity"

const NO_WAITING_SESSIONS: ReadonlySet<string> = new Set()
/** The trigger keeps its icon-button look; only the state styling changes. */
const UNAVAILABLE = "cursor-not-allowed"

interface CompanionActivityControlProps {
  companion: Companion
  sessions: readonly SessionInfo[]
  /** Shared header icon-button classes, so every action keeps one size. */
  triggerClassName: string
}

/**
 * The Companion header's activity action (#217): the same jobs response and
 * the same `ActivityList` as `/tasks`, scoped to the Companion's session
 * subtree where the flat job rows allow it. Escape closes the popover and
 * returns focus to the trigger; while the jobs read is loading or failed the
 * trigger stays focusable but honestly unavailable with its reason.
 */
export function CompanionActivityControl({
  companion,
  sessions,
  triggerClassName,
}: CompanionActivityControlProps) {
  const t = useT()
  const activity = useCompanionActivity()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const headingID = useId()
  const panelID = useId()
  const hintID = useId()

  const available = activity.status === "ready"
  const reason =
    activity.status === "loading"
      ? t("companion.header.activityLoading")
      : t("companion.header.activityUnavailable")
  const scope = scopeCompanionJobs(activity.jobs, sessions, companion.sessionID)
  const scopeNote = scope.scoped
    ? t("companion.activity.scoped", { name: companion.displayName })
    : activity.jobs.length > 0
      ? t("companion.activity.workspace", { name: companion.displayName })
      : null

  const close = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    // Land keyboard and screen-reader users in the revealed view instead of
    // leaving them on the trigger that just expanded.
    panelRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      // An outside press moves focus where the owner clicked; never pull it back.
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      close(true)
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
    // `close` only reads the trigger ref and the state setter.
  }, [open])

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="companion-header-activity"
        aria-label={t("companion.header.activity")}
        aria-haspopup={available ? "dialog" : undefined}
        aria-expanded={available ? open : undefined}
        aria-controls={available && open ? panelID : undefined}
        aria-disabled={available ? undefined : true}
        aria-describedby={available ? undefined : hintID}
        title={available ? t("companion.header.activity") : reason}
        onClick={() => {
          // A failed read is retried from here instead of staying dead for the
          // lifetime of the page after one transient error.
          if (activity.status === "error") {
            activity.retry()
            return
          }
          if (!available) return
          if (open) {
            setOpen(false)
            return
          }
          setOpen(true)
          void activity.refresh()
        }}
        className={`${triggerClassName} ${available ? "" : UNAVAILABLE}`}
      >
        <ActivityIcon className={`size-4 ${available ? "" : "text-muted"}`} />
      </button>

      {open && available ? (
        <div
          ref={panelRef}
          id={panelID}
          role="dialog"
          aria-modal="false"
          aria-labelledby={headingID}
          tabIndex={-1}
          data-testid="companion-activity"
          className="absolute end-0 top-full z-40 mt-1 flex max-h-[70vh] w-80 max-w-[calc(100vw_-_2rem)] flex-col rounded-card border border-subtle bg-surface p-3 shadow-lg"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 id={headingID} className="text-sm font-semibold">
                {t("companion.activity.title")}
              </h3>
              {scopeNote ? (
                <p data-testid="companion-activity-scope" className="text-xs text-muted">
                  {scopeNote}
                </p>
              ) : null}
            </div>
            <button
              type="button"
              data-testid="companion-activity-close"
              aria-label={t("companion.activity.close")}
              onClick={() => close(true)}
              className="btn btn-ghost btn-xs btn-square pointer-coarse:min-h-11"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>
          <div className="mt-2 min-h-0 overflow-y-auto">
            <ActivityList
              jobs={scope.jobs}
              sessions={sessions}
              waitingSessionIDs={NO_WAITING_SESSIONS}
              waitingKnown={false}
              stale={activity.stale}
              onChanged={activity.refresh}
            />
          </div>
        </div>
      ) : null}

      {available ? null : (
        <p id={hintID} className="sr-only">
          {reason}
        </p>
      )}
    </div>
  )
}
