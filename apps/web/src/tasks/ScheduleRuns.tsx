import { useEffect, useId, useRef, useState } from "react"
import type { AutomationRun, Schedule } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { api, ApiError } from "../api/client"
import { ChevronDownIcon } from "../components/icons"
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { formatDuration } from "../lib/format"
import { formatWhen } from "./format"

/** Host outcome strings mapped to catalogue labels; unknown values render raw. */
const OUTCOME_KEYS: Record<string, MessageKey> = {
  ok: "tasks.runs.outcomeOk",
  success: "tasks.runs.outcomeOk",
  completed: "tasks.runs.outcomeOk",
  error: "tasks.runs.outcomeFailed",
  failed: "tasks.runs.outcomeFailed",
  fired: "tasks.runs.outcomeFired",
  running: "tasks.runs.outcomeRunning",
  cancelled: "tasks.runs.outcomeCancelled",
  canceled: "tasks.runs.outcomeCancelled",
}

type RunsStatus = "idle" | "loading" | "ready" | "error" | "unsupported"

/**
 * Expandable run history of one schedule (#77). Runs load lazily on the first
 * expand and stay cached in this row's state, so toggling never refetches. A
 * host without history (501 `unsupported`, e.g. live OpenCode) reads as
 * unavailable, never as an empty history.
 */
export function ScheduleRunHistory({ schedule }: { schedule: Schedule }) {
  const t = useT()
  const { locale } = useI18n()
  const panelID = useId()
  const [expanded, setExpanded] = useState(false)
  const [status, setStatus] = useState<RunsStatus>("idle")
  const [runs, setRuns] = useState<AutomationRun[]>([])
  const loadingRef = useRef(false)
  const statusRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const focusStatusRef = useRef(false)

  const load = async (focusStatus = false) => {
    if (loadingRef.current) return
    loadingRef.current = true
    focusStatusRef.current = focusStatus
    setStatus("loading")
    try {
      const rows = await api.listScheduleRuns(schedule.id, 20)
      setRuns([...rows].sort((left, right) => right.startedAt - left.startedAt))
      setStatus("ready")
    } catch (error) {
      const unsupported =
        error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
      setStatus(unsupported ? "unsupported" : "error")
    } finally {
      loadingRef.current = false
    }
  }

  // A retry click unmounts the button it sat on; parking focus on the
  // loading status keeps it from dropping to <body> while the reload runs,
  // and at settle it moves on to the successor: the new Retry button on
  // error, the panel region otherwise.
  useEffect(() => {
    if (!focusStatusRef.current) return
    if (status === "loading") {
      statusRef.current?.focus()
      return
    }
    focusStatusRef.current = false
    ;(status === "error" ? retryRef.current : panelRef.current)?.focus()
  }, [status])

  const toggle = () => {
    const next = !expanded
    setExpanded(next)
    if (next && status === "idle") void load()
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        data-testid="tasks-runs-toggle"
        aria-expanded={expanded}
        aria-controls={panelID}
        aria-label={t("tasks.runs.toggle", { title: schedule.title })}
        onClick={toggle}
        className="btn btn-ghost btn-xs gap-1 pointer-coarse:min-h-11"
      >
        <ChevronDownIcon
          className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
        {t("tasks.runs.history")}
      </button>

      {expanded ? (
        <div ref={panelRef} id={panelID} tabIndex={-1} data-testid="tasks-runs-panel" className="mt-2">
          {status === "loading" ? (
            <div
              ref={statusRef}
              role="status"
              aria-live="polite"
              tabIndex={-1}
              data-testid="tasks-runs-loading"
              className="flex items-center gap-2 text-sm text-muted"
            >
              <span className="loading loading-spinner loading-sm" aria-hidden="true" />
              {t("tasks.runs.loading")}
            </div>
          ) : status === "unsupported" ? (
            <p role="status" data-testid="tasks-runs-unsupported" className="text-sm text-muted">
              {t("tasks.runs.unsupported")}
            </p>
          ) : status === "error" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" data-testid="tasks-runs-error" className="text-sm text-error">
                {t("tasks.runs.failed")}
              </p>
              <button
                ref={retryRef}
                type="button"
                data-testid="tasks-runs-retry"
                onClick={() => void load(true)}
                className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
              >
                {t("tasks.retry")}
              </button>
            </div>
          ) : runs.length === 0 ? (
            <p role="status" data-testid="tasks-runs-empty" className="text-sm text-muted">
              {t("tasks.runs.empty")}
            </p>
          ) : (
            <ul data-testid="tasks-runs-list" className="flex flex-col gap-2">
              {runs.map((run) => {
                const started = formatWhen(run.startedAt, locale)
                const outcomeKey = OUTCOME_KEYS[run.outcome.trim().toLowerCase()]
                return (
                  <li
                    key={run.id}
                    data-testid="tasks-run"
                    className="rounded-row border border-subtle bg-app px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span data-testid="tasks-run-outcome" className="badge badge-sm">
                        {outcomeKey ? t(outcomeKey) : run.outcome}
                      </span>
                      {started ? (
                        <span data-testid="tasks-run-started" className="text-xs text-muted">
                          {t("tasks.runs.started", { when: started })}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                      <span data-testid="tasks-run-duration">
                        {t("tasks.runs.duration", {
                          duration: formatDuration(
                            run.startedAt,
                            run.startedAt + run.durationMs,
                            locale,
                          ),
                        })}
                      </span>
                      <span>{t("tasks.runs.trigger", { text: run.trigger })}</span>
                      <span>{t("tasks.runs.action", { text: run.action })}</span>
                    </div>
                    {run.output ? (
                      <div className="mt-1">
                        <span className="block text-xs font-medium text-muted">
                          {t("tasks.runs.outputLabel")}
                        </span>
                        <p
                          data-testid="tasks-run-output"
                          className="line-clamp-4 whitespace-pre-wrap break-words text-sm text-secondary"
                        >
                          {run.output}
                        </p>
                      </div>
                    ) : null}
                    {run.error ? (
                      <div className="mt-1">
                        <span className="block text-xs font-medium text-error">
                          {t("tasks.runs.errorLabel")}
                        </span>
                        <p
                          data-testid="tasks-run-error-preview"
                          className="line-clamp-4 whitespace-pre-wrap break-words text-sm text-error"
                        >
                          {run.error}
                        </p>
                      </div>
                    ) : null}
                    {run.messageID && schedule.sessionID ? (
                      <Link
                        to={`/c/${encodeURIComponent(schedule.sessionID)}/${encodeURIComponent(run.messageID)}`}
                        data-testid="tasks-run-session"
                        aria-label={
                          started ? t("tasks.runs.openResultFrom", { when: started }) : undefined
                        }
                        className="mt-1 inline-block text-sm link link-hover"
                      >
                        {t("tasks.runs.openResult")}
                      </Link>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
