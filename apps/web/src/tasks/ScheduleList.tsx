import { useEffect, useRef, useState } from "react"
import type { CSSProperties } from "react"
import type { Schedule, ScheduleStatus, SessionInfo } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { formatWhen } from "./format"
import { ScheduleRunHistory } from "./ScheduleRuns"
import { ScheduleCreateForm } from "./ScheduleCreateForm"

const STATUS_KEYS: Record<ScheduleStatus, MessageKey> = {
  active: "tasks.status.active",
  paused: "tasks.status.paused",
  done: "tasks.status.done",
}

/** Text of one row's non-interactive block, mirrored into the island props. */
interface ScheduleRowCopyText {
  titleText: string
  promptText: string
  metaLines: readonly string[]
  errorText: string | null
  errorKeptText: string | null
  noSessionText: string | null
}

// Conservative DejaVu-cautious columns for the narrowest 262 pt row text column
// (320 px viewport − 32 pt TasksPage px-4 − 2 pt li border − 24 pt p-3).
const TITLE_COLUMNS = 23
const TITLE_FIRST_COLUMNS = 15
const PROMPT_COLUMNS = 26
// One meta span can use at most 262 - 16 = 246 pt after budgeting one
// gap-x-4; at 13 px, using a full em per character gives floor(246 / 13) = 18
// conservative columns. Count each independently wrapping span vertically.
const META_COLUMNS = 18
const HEADER_LINE = 20
const PROMPT_LINE = 20
const META_LINE = 17
const COPY_GAP = 4
export const SCHEDULE_ROW_COPY_MIN_SEAT = 60
export const SCHEDULE_ROW_COPY_MAX_SEAT = 480

/** Wrapped line count of the non-interactive row text block; mirrored in Rust. */
export function scheduleRowCopySeat(copy: ScheduleRowCopyText): number {
  const titleChars = [...copy.titleText].length
  const wideLines = Math.max(1, Math.ceil(titleChars / TITLE_COLUMNS))
  const firstLines = Math.max(1, Math.ceil(titleChars / TITLE_FIRST_COLUMNS))
  const headerLines = firstLines <= 1 ? 1 : wideLines + 1
  let height = HEADER_LINE * headerLines
  height += COPY_GAP + PROMPT_LINE * Math.max(1, Math.ceil([...copy.promptText].length / PROMPT_COLUMNS))
  const items = [...copy.metaLines, ...(copy.errorText ? [copy.errorText] : [])]
  if (items.length > 0) {
    // The host is a flex-wrap row of separately wrapping spans, not text chips:
    // their max-content widths cannot safely be packed from character counts.
    const lines = items.reduce(
      (total, item) => total + Math.max(1, Math.ceil([...item].length / META_COLUMNS)),
      0,
    )
    height += COPY_GAP + META_LINE * lines
  }
  if (copy.errorKeptText)
    height += COPY_GAP + META_LINE * Math.max(1, Math.ceil([...copy.errorKeptText].length / META_COLUMNS))
  if (copy.noSessionText)
    height += COPY_GAP + META_LINE * Math.max(1, Math.ceil([...copy.noSessionText].length / META_COLUMNS))
  return Math.min(SCHEDULE_ROW_COPY_MAX_SEAT, Math.max(SCHEDULE_ROW_COPY_MIN_SEAT, height))
}

/**
 * Visual mirror of one schedule row's non-interactive text block (#165, #261).
 * The host keeps the fallback spans, testids, aria, link, buttons and focus
 * lifecycle; the `aria-hidden` overlay covers only this text block.
 */
function ScheduleRowCopy({ copy, statusText, seat }: {
  copy: ScheduleRowCopyText
  statusText: string
  seat: number
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-[var(--schedule-row-copy-seat)]"
    >
      <RuneSurface
        island="openchat-schedule-row-copy"
        props={{ ...copy, statusText, seat }}
        className="h-[var(--schedule-row-copy-seat)] w-full"
      />
    </div>
  )
}

/** Post-commit focus intention recorded at settle; afterDelete carries
 * the pre-delete successor row (or the section heading as fallback). */
type PendingFocus =
  | { kind: "action" | "delete-confirm" | "delete"; scheduleID: string }
  | { kind: "afterDelete"; nextID: string | null }

interface ScheduleListProps {
  sessions: readonly SessionInfo[]
  schedules: readonly Schedule[]
  /** True when the last silent reload failed and rows may be stale. */
  stale: boolean
  /** Re-read schedules and jobs after a mutation. */
  onChanged: () => Promise<void>
}

export function ScheduleList({ sessions, schedules, stale, onChanged }: ScheduleListProps) {
  const t = useT()
  const { locale } = useI18n()
  const [busyID, setBusyID] = useState<string | null>(null)
  const [confirmID, setConfirmID] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null)
  const actionRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const deleteRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const deleteConfirmRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const deleteCancelRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const noticeRef = useRef<HTMLParagraphElement | null>(null)

  // Entering delete-confirm focuses its safe choice: Cancel (title-labelled).
  useEffect(() => {
    if (confirmID) deleteCancelRefs.current.get(confirmID)?.focus()
  }, [confirmID])

  const statusLabel = (schedule: Schedule) =>
    t((STATUS_KEYS as Partial<Record<string, MessageKey>>)[schedule.status] ?? "tasks.status.unknown")

  // Post-commit settle restore (instructions-editor pattern, no rAF): a
  // settle only records the intention; this effect acts after the
  // busy=false commit, displaced-only (<body>/null or the notice the busy
  // start parked focus on) — never stealing focus placed elsewhere.
  useEffect(() => {
    if (!pendingFocus || busyID !== null) return
    setPendingFocus(null)
    const active = document.activeElement
    const displaced =
      active === null || active === document.body || active === noticeRef.current
    if (!displaced) return
    if (pendingFocus.kind === "afterDelete") {
      if (pendingFocus.nextID) deleteRefs.current.get(pendingFocus.nextID)?.focus()
      else headingRef.current?.focus()
    } else if (pendingFocus.kind === "action")
      actionRefs.current.get(pendingFocus.scheduleID)?.focus()
    else if (pendingFocus.kind === "delete-confirm")
      deleteConfirmRefs.current.get(pendingFocus.scheduleID)?.focus()
    else deleteRefs.current.get(pendingFocus.scheduleID)?.focus()
  }, [pendingFocus, busyID])

  const changeSchedule = async (action: "pause" | "resume" | "delete", schedule: Schedule) => {
    if (busyID !== null) return
    const index = schedules.findIndex((row) => row.id === schedule.id)
    // Busy disables the invoker, which would drop focus to <body>: park it
    // on the always-mounted notice region first (settle restores below).
    noticeRef.current?.focus()
    setBusyID(schedule.id)
    setBanner(null)
    setNotice(null)
    let failed = false
    let succeeded = false
    try {
      if (action === "pause") await api.pauseSchedule(schedule.id)
      else if (action === "resume") await api.resumeSchedule(schedule.id)
      else await api.deleteSchedule(schedule.id)
      setConfirmID(null)
      if (action === "delete") setNotice(t("tasks.action.deleted", { title: schedule.title }))
      succeeded = true
      await onChanged()
    } catch {
      failed = true
      setBanner(t("tasks.action.failed"))
    } finally {
      setBusyID(null)
      if (failed)
        setPendingFocus({
          kind: action === "delete" ? "delete-confirm" : "action",
          scheduleID: schedule.id,
        })
      else if (succeeded && action === "delete")
        setPendingFocus({ kind: "afterDelete", nextID: schedules[index + 1]?.id ?? null })
      else if (succeeded) setPendingFocus({ kind: "action", scheduleID: schedule.id })
    }
  }

  return (
    <section aria-labelledby="tasks-schedules-heading" data-testid="tasks-schedules">
      <h2 id="tasks-schedules-heading" ref={headingRef} tabIndex={-1} className="text-base font-semibold">
        {t("tasks.schedules")}
      </h2>
      <p role="status" data-testid="tasks-schedules-stale" className={stale ? "mt-1 text-sm text-muted" : "text-sm"}>
        {stale ? t("tasks.activity.stale") : ""}
      </p>

      {banner ? <div className="mt-2"><ErrorBanner message={banner} onDismiss={() => setBanner(null)} /></div> : null}
      <p ref={noticeRef} tabIndex={-1} role="status" aria-live="polite" data-testid="tasks-create-notice" className="mt-2 text-sm text-muted">
        {notice ?? ""}
      </p>

      {schedules.length === 0 ? (
        <p data-testid="tasks-schedules-empty" className="mt-2 text-sm text-muted">
          {t("tasks.schedules.empty")}
        </p>
      ) : (
        <ul data-testid="tasks-schedule-list" className="mt-2 flex flex-col gap-2">
          {schedules.map((schedule) => {
            const nextRun = formatWhen(schedule.nextRunAt, locale)
            const endsAt = formatWhen(schedule.endsAt, locale)
            const lastRun = formatWhen(schedule.lastRunAt, locale)
            const confirming = confirmID === schedule.id
            const statusText = statusLabel(schedule)
            const triggerText =
              schedule.triggerKind === "every" && schedule.triggerDetail
                ? t("tasks.schedules.every", { text: schedule.triggerDetail })
                : schedule.triggerKind === "cron" && schedule.triggerDetail
                  ? t("tasks.schedules.cron", { text: schedule.triggerDetail })
                  : schedule.triggerKind === "event" && schedule.triggerDetail
                    ? t("tasks.schedules.event", { text: schedule.triggerDetail })
                    : null
            const timezoneText = schedule.timezone
              ? t("tasks.schedules.timezone", { text: schedule.timezone })
              : null
            const nextRunText =
              schedule.status === "active" && nextRun
                ? t("tasks.schedules.nextRun", { when: nextRun })
                : null
            const endsAtText = endsAt ? t("tasks.schedules.endsAt", { when: endsAt }) : null
            const runsText = t("tasks.schedules.runs", { count: schedule.runCount })
            const lastRunText = lastRun ? t("tasks.schedules.lastRun", { when: lastRun }) : null
            const rowCopy: ScheduleRowCopyText = {
              titleText: schedule.title,
              promptText: t("tasks.schedules.prompt", { text: schedule.prompt }),
              metaLines: [triggerText, timezoneText, nextRunText, endsAtText, runsText, lastRunText]
                .filter((line): line is string => line !== null),
              errorText: schedule.lastError
                ? t("tasks.schedules.error", { text: schedule.lastError })
                : null,
              errorKeptText: schedule.lastError ? t("tasks.schedules.errorKept") : null,
              noSessionText: schedule.sessionID ? null : t("tasks.schedules.noSession"),
            }
            const seat = scheduleRowCopySeat(rowCopy)
            const seatStyle = { "--schedule-row-copy-seat": `${seat}px` } as CSSProperties
            return (
              <li
                key={schedule.id}
                data-testid="tasks-schedule"
                className="rounded-card border border-subtle bg-surface p-3"
              >
                {/* Keep host text in normal flow: if its conservative seat is
                    capped, the row can still grow and leave sibling actions below. */}
                <div
                  className="relative min-h-[var(--schedule-row-copy-seat)]"
                  style={seatStyle}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words text-sm font-medium">{rowCopy.titleText}</span>
                    <span data-testid="tasks-schedule-status" className="badge badge-sm">
                      {statusText}
                    </span>
                  </div>
                  <p data-testid="tasks-schedule-prompt" className="mt-1 min-w-0 break-words text-sm text-secondary">
                    {rowCopy.promptText}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
                    {triggerText ? (
                      <span data-testid="tasks-schedule-trigger" className="min-w-0 break-words">{triggerText}</span>
                    ) : null}
                    {timezoneText ? (
                      <span data-testid="tasks-schedule-timezone" className="min-w-0 break-words">{timezoneText}</span>
                    ) : null}
                    {nextRunText ? <span className="min-w-0 break-words">{nextRunText}</span> : null}
                    {endsAtText ? <span className="min-w-0 break-words">{endsAtText}</span> : null}
                    <span className="min-w-0 break-words">{runsText}</span>
                    {lastRunText ? <span className="min-w-0 break-words">{lastRunText}</span> : null}
                    {rowCopy.errorText ? (
                      <span className="min-w-0 break-words text-error">{rowCopy.errorText}</span>
                    ) : null}
                  </div>
                  {rowCopy.errorKeptText ? (
                    <p className="mt-1 min-w-0 break-words text-xs text-muted">{rowCopy.errorKeptText}</p>
                  ) : null}
                  {rowCopy.noSessionText ? (
                    <span className="mt-1 block min-w-0 break-words text-xs text-muted">{rowCopy.noSessionText}</span>
                  ) : null}
                  <ScheduleRowCopy copy={rowCopy} statusText={statusText} seat={seat} />
                </div>
                {schedule.sessionID ? (
                  <Link
                    to={`/c/${schedule.sessionID}`}
                    data-testid="tasks-schedule-session"
                    className="mt-1 inline-block min-w-0 break-words text-sm link link-hover"
                  >
                    {t("tasks.schedules.session", {
                      title:
                        sessions.find((session) => session.id === schedule.sessionID)?.title ??
                        schedule.sessionID,
                    })}
                  </Link>
                ) : null}
                <ScheduleRunHistory schedule={schedule} />
                <div className="mt-2 flex flex-wrap gap-2">
                  {schedule.status === "paused" ? (
                    <button
                      type="button"
                      data-testid="tasks-resume"
                      ref={(node) => { actionRefs.current.set(schedule.id, node) }}
                      disabled={busyID !== null}
                      onClick={() => void changeSchedule("resume", schedule)}
                      className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                    >
                      {t("tasks.action.resume", { title: schedule.title })}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="tasks-pause"
                      ref={(node) => { actionRefs.current.set(schedule.id, node) }}
                      disabled={busyID !== null || schedule.status === "done"}
                      onClick={() => void changeSchedule("pause", schedule)}
                      className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                    >
                      {t("tasks.action.pause", { title: schedule.title })}
                    </button>
                  )}
                  {confirming ? (
                    <>
                      <span className="w-full text-xs text-muted" data-testid="tasks-delete-note">
                        {t("tasks.action.deleteNote")}
                      </span>
                      <button
                        type="button"
                        data-testid="tasks-delete-confirm"
                        ref={(node) => { deleteConfirmRefs.current.set(schedule.id, node) }}
                        disabled={busyID !== null}
                        onClick={() => void changeSchedule("delete", schedule)}
                        className="btn btn-error btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                      >
                        {t("tasks.action.confirm", { title: schedule.title })}
                      </button>
                      <button
                        type="button"
                        data-testid="tasks-delete-cancel"
                        ref={(node) => { deleteCancelRefs.current.set(schedule.id, node) }}
                        onClick={() => {
                          setConfirmID(null)
                          setPendingFocus({ kind: "delete", scheduleID: schedule.id })
                        }}
                        className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                      >
                        {t("tasks.action.cancel", { title: schedule.title })}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid="tasks-delete"
                      ref={(node) => { deleteRefs.current.set(schedule.id, node) }}
                      disabled={busyID !== null}
                      onClick={() => setConfirmID(schedule.id)}
                      className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                    >
                      {t("tasks.action.delete", { title: schedule.title })}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <ScheduleCreateForm
        sessions={sessions}
        onChanged={onChanged}
        onNotice={(text) => {
          setBanner(null)
          setNotice(text)
        }}
        onBanner={setBanner}
      />
    </section>
  )
}
