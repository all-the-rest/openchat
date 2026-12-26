import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react"
import type { BackgroundJob, Schedule, SessionInfo } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { DiagnosticsLink } from "../components/DiagnosticsLink"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { ActivityList } from "./ActivityList"
import { ScheduleList } from "./ScheduleList"

type LoadStatus = "loading" | "ready" | "error"

/** Silent reload cadence for jobs/schedules: no job events exist host-side. */
export const TASKS_POLL_INTERVAL_MS = 30_000

// Conservative 18 code-point columns for the 262 pt note text column (320 px
// − 32 pt px-4 − 2 pt border-subtle − 24 pt px-3); 14.56 pt/col ≥ 10.5 pt em
// at 14 px. `py-2` adds 16 pt. Mirrored in `tasks_server_note_copy.rs`.
const NOTE_COLUMNS = 18
const NOTE_LINE = 20 // --text-sm--line-height: 1.25rem
const NOTE_PAD_Y = 16 // py-2 (8 + 8)
export const TASKS_SERVER_NOTE_COPY_MIN_SEAT = 36
export const TASKS_SERVER_NOTE_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `tasks_server_note_copy.rs`; null above the cap keeps visible DOM copy. */
export function tasksServerNoteCopySeat(noteText: string): number | null {
  const lines = (text: string) => Math.max(1, Math.ceil([...text].length / NOTE_COLUMNS))
  const required = NOTE_LINE * lines(noteText) + NOTE_PAD_Y
  return required > TASKS_SERVER_NOTE_COPY_MAX_SEAT ? null : Math.max(TASKS_SERVER_NOTE_COPY_MIN_SEAT, required)
}

// Conservative 20 code-point columns for the full-width 288 pt activity
// description column (320 px − 32 pt px-4); 14.40 pt/col ≥ one full-width
// 14 px glyph advance. Mirrored in `tasks_activity_description_copy.rs`.
const DESCRIPTION_COLUMNS = 20
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
export const TASKS_ACTIVITY_DESCRIPTION_COPY_MIN_SEAT = 20
export const TASKS_ACTIVITY_DESCRIPTION_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `tasks_activity_description_copy.rs`; null above the cap keeps visible DOM copy. */
export function tasksActivityDescriptionCopySeat(descriptionText: string): number | null {
  const lines = (text: string) => Math.max(1, Math.ceil([...text].length / DESCRIPTION_COLUMNS))
  const required = DESCRIPTION_LINE * lines(descriptionText)
  return required > TASKS_ACTIVITY_DESCRIPTION_COPY_MAX_SEAT
    ? null
    : Math.max(TASKS_ACTIVITY_DESCRIPTION_COPY_MIN_SEAT, required)
}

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

  const noteText = t("tasks.serverNote")
  const seat = tasksServerNoteCopySeat(noteText)
  const seatStyle = seat === null ? undefined : { "--tasks-server-note-copy-seat": `${seat}px` } as CSSProperties

  const descriptionText = t("tasks.activity.description")
  const descriptionSeat = tasksActivityDescriptionCopySeat(descriptionText)
  const descriptionSeatStyle =
    descriptionSeat === null
      ? undefined
      : { "--tasks-activity-description-copy-seat": `${descriptionSeat}px` } as CSSProperties

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{t("tasks.title")}</h1>
          <p className="text-sm text-muted">{t("tasks.description")}</p>
        </header>

        <div className={seat === null ? "" : "relative"} style={seatStyle}>
          <p
            role="note"
            data-testid="tasks-server-note"
            className={`break-words rounded-row border border-subtle bg-surface px-3 py-2 text-sm text-secondary${seat === null ? "" : " relative min-h-[calc(var(--tasks-server-note-copy-seat)+2px)]"}`}
          >
            {noteText}
          </p>
          {seat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[1px] top-[1px] h-[var(--tasks-server-note-copy-seat)]"
            >
              <RuneSurface
                island="openchat-tasks-server-note-copy"
                props={{ noteText, seat }}
                className="h-full w-full"
              />
            </div>
          )}
        </div>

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
              <div
                className={`mt-1${descriptionSeat === null ? "" : " relative min-h-[var(--tasks-activity-description-copy-seat)]"}`}
                style={descriptionSeatStyle}
              >
                <p className="text-sm text-muted break-words">{descriptionText}</p>
                {descriptionSeat === null ? null : (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[var(--tasks-activity-description-copy-seat)]"
                  >
                    <RuneSurface
                      island="openchat-tasks-activity-description-copy"
                      props={{ descriptionText, seat: descriptionSeat }}
                      className="h-full w-full"
                    />
                  </div>
                )}
              </div>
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
