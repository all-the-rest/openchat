import type { Companion, SessionInfo } from "@openchat/contracts"
import { useEffect, useId, useRef, useState, type CSSProperties } from "react"
import { ActivityList } from "../tasks/ActivityList"
import { ActivityIcon, CloseIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { scopeCompanionJobs } from "./activity-scope"
import { useCompanionActivity } from "./useCompanionActivity"

const NO_WAITING_SESSIONS: ReadonlySet<string> = new Set()
/** The trigger keeps its icon-button look; only the state styling changes. */
const UNAVAILABLE = "cursor-not-allowed"

// Narrowest copy column: popover `max-w-[calc(100vw_-_2rem)]` = 288 pt at a
// 320 px viewport − 24 pt `p-3` − 8 pt `gap-2` − 24 pt close button = 232 pt.
// Conservative code-point columns leave margin for wide CJK and emoji glyphs.
// Mirrored in `apps/web-rune/src/companion_activity_header_copy.rs`.
const HEADING_COLUMNS = 18
const SCOPE_COLUMNS = 22
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const SCOPE_LINE = 17 // --text-xs--line-height: 1.0625rem
const MIN_SEAT = 20
const MAX_SEAT = 220

/** Exact island canvas height mirrored by `host_seat` in `companion_activity_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function companionActivityHeaderCopySeat(
  headingText: string,
  scopeText: string | null,
): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required =
    HEADING_LINE * lines(headingText, HEADING_COLUMNS) +
    (scopeText === null ? 0 : SCOPE_LINE * lines(scopeText, SCOPE_COLUMNS))
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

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
  const scopeText = scope.scoped
    ? t("companion.activity.scoped", { name: companion.displayName })
    : activity.jobs.length > 0
      ? t("companion.activity.workspace", { name: companion.displayName })
      : null
  const headingText = t("companion.activity.title")
  const seat = companionActivityHeaderCopySeat(headingText, scopeText)
  // Updated on every render so scope/display-name/locale toggles resize the
  // reserved seat and the same RuneSurface updates through apply_props.
  const seatStyle = { "--companion-activity-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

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
            <div
              className={seat === null ? "min-w-0" : "relative min-w-0 min-h-[var(--companion-activity-header-copy-seat)]"}
              style={seat === null ? undefined : seatStyle}
            >
              <h3 id={headingID} className="break-words text-sm font-semibold">
                {headingText}
              </h3>
              {scopeText ? (
                <p data-testid="companion-activity-scope" className="break-words text-xs text-muted">
                  {scopeText}
                </p>
              ) : null}
              {seat === null ? null : (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute start-0 top-0 h-[var(--companion-activity-header-copy-seat)] w-full"
                >
                  <RuneSurface
                    island="openchat-companion-activity-header-copy"
                    props={{ headingText, scopeText, seat }}
                    className="h-full w-full"
                  />
                </div>
              )}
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
