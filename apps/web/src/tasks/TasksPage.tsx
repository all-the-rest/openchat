import { useCallback, useEffect, useRef, useState } from "react"
import type { BackgroundJob, Schedule, SessionInfo } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { DiagnosticsLink } from "../components/DiagnosticsLink"
import { useT } from "../i18n/provider"
import { ActivityList } from "./ActivityList"
import { ScheduleList } from "./ScheduleList"

type LoadStatus = "loading" | "ready" | "error"

/** Silent reload cadence for jobs/schedules: no job events exist host-side. */
export const TASKS_POLL_INTERVAL_MS = 30_000

/**
 * `/tasks` — the task board from spec 06. Schedules are listed per session
 * because the host API requires a session id; jobs are already flat. The page
 * states that schedules run on the server, independent of this browser, and
 * re-reads silently every 30 s (a failed silent re-read keeps the rows and
 * marks them stale instead of freezing silently).
 */
export function TasksPage() {
  const t = useT()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [stale, setStale] = useState(false)
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [jobs, setJobs] = useState<BackgroundJob[]>([])
  const [waitingSessionIDs, setWaitingSessionIDs] = useState<ReadonlySet<string>>(new Set())
  const [waitingKnown, setWaitingKnown] = useState(false)
  const alive = useRef(true)
  const readyRef = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(async (silent: boolean) => {
    if (!silent) setStatus("loading")
    try {
      const [sessionRows, jobRows] = await Promise.all([api.listSessions(), api.jobs()])
      const grouped = await Promise.all(sessionRows.map((session) => api.listSchedules(session.id)))
      if (!alive.current) return
      setSessions(sessionRows)
      setSchedules(grouped.flat())
      setJobs(jobRows)
      setStatus("ready")
      setStale(false)
      readyRef.current = true
    } catch {
      if (!alive.current) return
      // A failed silent reload keeps the rows on screen and says so; only an
      // initial/manual load failure replaces the page with an error state.
      if (silent && readyRef.current) {
        setStale(true)
      } else {
        setStatus("error")
      }
    }
    // Waiting-for-approval cross-reference (#73 queue): a failed read makes
    // the waiting state unknown (not silently empty or stale) — Activity
    // shows the unknown note and omits waiting assertions until a read
    // succeeds again. The queue itself stays authoritative.
    try {
      const approvals = await api.pendingApprovals()
      if (!alive.current) return
      setWaitingSessionIDs(new Set(approvals.requests.map((request) => request.sessionID)))
      setWaitingKnown(true)
    } catch {
      if (alive.current) setWaitingKnown(false)
    }
  }, [])

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    const timer = setInterval(() => {
      if (readyRef.current) void load(true)
    }, TASKS_POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [load])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{t("tasks.title")}</h1>
          <p className="text-sm text-muted">{t("tasks.description")}</p>
        </header>

        <p
          role="note"
          data-testid="tasks-server-note"
          className="rounded-row border border-subtle bg-surface px-3 py-2 text-sm text-secondary"
        >
          {t("tasks.serverNote")}
        </p>

        {status === "loading" ? (
          <div
            role="status"
            aria-live="polite"
            data-testid="tasks-loading"
            className="flex items-center gap-2 text-sm text-muted"
          >
            <span className="loading loading-spinner loading-sm" aria-hidden="true" />
            {t("tasks.loading")}
          </div>
        ) : status === "error" ? (
          <div className="flex flex-col items-start gap-2">
            <ErrorBanner message={t("tasks.loadFailed")} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void load(false)} className="btn btn-sm pointer-coarse:min-h-11">
                {t("tasks.retry")}
              </button>
              <DiagnosticsLink />
            </div>
          </div>
        ) : (
          <>
            <ScheduleList
              sessions={sessions}
              schedules={schedules}
              stale={stale}
              onChanged={() => load(true)}
            />
            <section aria-labelledby="tasks-activity-heading" data-testid="tasks-activity-section">
              <h2 id="tasks-activity-heading" className="text-base font-semibold">
                {t("tasks.activity.title")}
              </h2>
              <p className="mt-1 text-sm text-muted">{t("tasks.activity.description")}</p>
              <div className="mt-2">
                <ActivityList
                  jobs={jobs}
                  sessions={sessions}
                  waitingSessionIDs={waitingSessionIDs}
                  waitingKnown={waitingKnown}
                  stale={stale}
                  onChanged={() => load(true)}
                />
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
