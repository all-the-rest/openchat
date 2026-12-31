import { useEffect, useRef, useState } from "react"
import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { ChevronDownIcon } from "../components/icons"
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import {
  ACTIVITY_GROUP_ORDER,
  GROUP_KEYS,
  KIND_KEYS,
  STATUS_KEYS,
  groupActivityJobs,
  jobAfterStopped,
  jobLabelNeedsSessionSuffix,
  taskSessionID,
  taskSteerSessionID,
  type ActivityGroupID,
} from "./activity"
import { formatWhen } from "./format"
import { ActivitySteerControls } from "./ActivitySteerControls"

const NO_WAITING_SESSIONS: ReadonlySet<string> = new Set()
type ControlKind = "toggle" | "stop" | "confirm" | "cancel" | "redirect" | "send"
/** Post-commit focus intention recorded at settle; afterStop carries the
 * pre-stop successor toggle (or its group heading as fallback). */
type PendingFocus =
  | { jobID: string; control: ControlKind }
  | { jobID: string; control: "afterStop"; nextID: string | null; groupID: ActivityGroupID }
interface ActivityListProps {
  jobs: readonly BackgroundJob[]
  sessions: readonly SessionInfo[]
  /** Conversations with a pending approval (cross-referenced from the queue). */
  waitingSessionIDs: ReadonlySet<string>
  /** False when the approvals read failed: waiting is unknown, not empty. */
  waitingKnown: boolean
  /** True when the last silent reload failed and rows may be stale. */
  stale: boolean
  /** Re-read jobs after a stop/redirect. */
  onChanged: () => Promise<void>
}

/**
 * Activity (#72): background jobs grouped by the states the backend supplies
 * (running / waiting-for-approval-by-cross-reference / done / failed). A row
 * expands to its honest detail: times, conversation + parent links, and —
 * only for running subagent tasks positively identified by childSessionID —
 * stop (session interrupt) and redirect (queued follow-up prompt).
 */
export function ActivityList({ jobs, sessions, waitingSessionIDs, waitingKnown, stale, onChanged }: ActivityListProps) {
  const t = useT()
  const { locale } = useI18n()
  const [expandedID, setExpandedID] = useState<string | null>(null)
  const [confirmStopID, setConfirmStopID] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [busyID, setBusyID] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [countAnnouncement, setCountAnnouncement] = useState("")
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null)
  const toggleRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const stopRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const confirmRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const cancelRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const redirectRefs = useRef(new Map<string, HTMLTextAreaElement | null>())
  const sendRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const headingRefs = useRef(new Map<string, HTMLHeadingElement | null>())
  const statusRef = useRef<HTMLParagraphElement | null>(null)
  const lastFocusRef = useRef<{ jobID: string; control: ControlKind } | null>(null)
  const previousCountsRef = useRef<string | null>(null)

  const sessionByID = new Map(sessions.map((session) => [session.id, session]))
  const groups = groupActivityJobs(jobs, waitingKnown ? waitingSessionIDs : NO_WAITING_SESSIONS)
  const countsKey = ACTIVITY_GROUP_ORDER.map((groupID) => groups[groupID].length).join(":")

  // Announce group-count changes from silent polls once per change.
  useEffect(() => {
    if (previousCountsRef.current === null) {
      previousCountsRef.current = countsKey
      return
    }
    if (previousCountsRef.current !== countsKey) {
      previousCountsRef.current = countsKey
      setCountAnnouncement(
        ACTIVITY_GROUP_ORDER.map((groupID) => t(GROUP_KEYS[groupID], { count: groups[groupID].length })).join(" · "),
      )
    }
  }, [countsKey, groups, t])

  const jobLabel = (job: BackgroundJob) => {
    const own = taskSessionID(job)
    return own && jobLabelNeedsSessionSuffix(job, jobs)
      ? t("tasks.jobs.kindWithSession", {
          kind: t(KIND_KEYS[job.kind]),
          title: job.title ?? job.id,
          session: own.slice(-8),
        })
      : t("tasks.jobs.kind", { kind: t(KIND_KEYS[job.kind]), title: job.title ?? job.id })
  }
  const statusLabel = (job: BackgroundJob) => {
    const key =
      (STATUS_KEYS as Partial<Record<string, MessageKey>>)[job.status] ?? "tasks.status.unknown"
    return t(key)
  }

  const controlNode = (jobID: string, control: ControlKind) => {
    switch (control) {
      case "toggle": return toggleRefs.current.get(jobID) ?? null
      case "stop": return stopRefs.current.get(jobID) ?? null
      case "confirm": return confirmRefs.current.get(jobID) ?? null
      case "cancel": return cancelRefs.current.get(jobID) ?? null
      case "redirect": return redirectRefs.current.get(jobID) ?? null
      case "send": return sendRefs.current.get(jobID) ?? null
    }
  }

  // Post-commit settle restore (instructions-editor pattern, no rAF): a
  // settle only records the intention; this effect acts after the
  // busy=false commit, displaced-only (<body>/null or the parked status
  // notice). Declared before the poll-remount restore and clears its
  // memory, so one mechanism wins per displacement.
  useEffect(() => {
    if (!pendingFocus || busyID !== null) return
    setPendingFocus(null)
    const active = document.activeElement
    const displaced =
      active === null || active === document.body || active === statusRef.current
    if (!displaced) return
    lastFocusRef.current = null
    if (pendingFocus.control === "afterStop") {
      if (pendingFocus.nextID) toggleRefs.current.get(pendingFocus.nextID)?.focus()
      else headingRefs.current.get(pendingFocus.groupID)?.focus()
      return
    }
    controlNode(pendingFocus.jobID, pendingFocus.control)?.focus()
  }, [pendingFocus, busyID])

  // A silent poll can remount a focused row control (group move). Restore
  // that same control only when focus was displaced to <body> — never steal
  // focus the user has since placed elsewhere.
  useEffect(() => {
    const displaced = lastFocusRef.current
    if (!displaced || document.activeElement !== document.body) return
    const node = controlNode(displaced.jobID, displaced.control)
    if (node) {
      lastFocusRef.current = null
      node.focus()
    }
  }, [jobs, waitingSessionIDs, waitingKnown])

  // Entering stop-confirm parks focus on its safe choice: Cancel.
  useEffect(() => {
    if (confirmStopID) cancelRefs.current.get(confirmStopID)?.focus()
  }, [confirmStopID])

  const trackFocus = (event: React.FocusEvent) => {
    const target = event.target as HTMLElement
    const jobID = target.dataset.jobId
    const control = target.dataset.control as ControlKind | undefined
    if (jobID && control) lastFocusRef.current = { jobID, control }
  }

  const stopTask = async (job: BackgroundJob) => {
    const sessionID = taskSteerSessionID(job)
    if (sessionID === undefined || busyID !== null) return
    statusRef.current?.focus()
    setBusyID(job.id)
    setBanner(null)
    setNotice(null)
    let failed = false
    let succeeded = false
    try {
      await api.interrupt(sessionID)
      setConfirmStopID(null)
      setNotice(t("tasks.activity.stopped", { title: jobLabel(job) }))
      succeeded = true
      await onChanged()
    } catch {
      failed = true
      setBanner(t("tasks.activity.stopFailed", { title: jobLabel(job) }))
    } finally {
      setBusyID(null)
      if (failed) setPendingFocus({ jobID: job.id, control: "confirm" })
      else if (succeeded) {
        const groupID =
          ACTIVITY_GROUP_ORDER.find((id) => groups[id].some((row) => row.id === job.id)) ?? "running"
        setPendingFocus({ jobID: job.id, control: "afterStop", nextID: jobAfterStopped(groups, job.id), groupID })
      }
    }
  }

  const redirectTask = async (job: BackgroundJob) => {
    const sessionID = taskSteerSessionID(job)
    const text = (drafts[job.id] ?? "").trim()
    if (sessionID === undefined || busyID !== null || text.length === 0) return
    statusRef.current?.focus()
    setBusyID(job.id)
    setBanner(null)
    setNotice(null)
    let failed = false
    let succeeded = false
    try {
      await api.prompt(sessionID, { text, delivery: "queue" })
      setDrafts((current) => ({ ...current, [job.id]: "" }))
      setNotice(t("tasks.activity.redirectSent", { title: jobLabel(job) }))
      succeeded = true
    } catch {
      failed = true
      setBanner(t("tasks.activity.redirectFailed", { title: jobLabel(job) }))
    } finally {
      setBusyID(null)
      if (failed) setPendingFocus({ jobID: job.id, control: "send" })
      else if (succeeded) setPendingFocus({ jobID: job.id, control: "redirect" })
    }
  }

  const staleNote = (
    <p role="status" data-testid="tasks-activity-stale" className={stale ? "mb-2 text-sm text-muted" : "text-sm"}>
      {stale ? t("tasks.activity.stale") : ""}
    </p>
  )
  const waitingNote = !waitingKnown ? (
    <p role="status" data-testid="tasks-activity-waiting-unknown" className="mb-2 text-sm text-muted">
      {t("tasks.activity.waitingUnknown")}
    </p>
  ) : null
  const countRegion = (
    <p role="status" aria-live="polite" data-testid="tasks-activity-counts" className="sr-only">
      {countAnnouncement}
    </p>
  )

  if (jobs.length === 0) {
    return (
      <div data-testid="tasks-activity" onFocus={trackFocus}>
        {countRegion}
        {staleNote}
        {waitingNote}
        <p data-testid="tasks-jobs-empty" className="text-sm text-muted">
          {t("tasks.jobs.empty")}
        </p>
      </div>
    )
  }

  return (
    <div data-testid="tasks-activity" onFocus={trackFocus}>
      {countRegion}
      {staleNote}
      {waitingNote}
      {banner ? (
        <div className="mb-2">
          <ErrorBanner message={banner} onDismiss={() => setBanner(null)} />
        </div>
      ) : null}
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        data-testid="tasks-activity-notice"
        className="mb-2 text-sm text-muted"
      >
        {notice ?? ""}
      </p>

      {ACTIVITY_GROUP_ORDER.filter((groupID) => groups[groupID].length > 0).map((groupID) => (
        <section key={groupID} aria-labelledby={`tasks-activity-${groupID}`} className="mt-4 first:mt-0">
          <h3
            id={`tasks-activity-${groupID}`}
            ref={(node) => { headingRefs.current.set(groupID, node) }}
            tabIndex={-1}
            className="text-sm font-semibold"
          >
            {t(GROUP_KEYS[groupID], { count: groups[groupID].length })}
          </h3>
          <ul data-testid={`tasks-activity-group-${groupID}`} className="mt-2 flex flex-col gap-2">
            {groups[groupID].map((job) => {
              const label = jobLabel(job)
              const detailID = `tasks-activity-detail-${job.id}`
              const ownSessionID = taskSessionID(job)
              const ownSession = ownSessionID ? sessionByID.get(ownSessionID) : undefined
              const parentID = ownSession?.parentID
              const parentSession = parentID ? sessionByID.get(parentID) : undefined
              const steerID = taskSteerSessionID(job)
              const expanded = expandedID === job.id
              const confirming = confirmStopID === job.id
              const started = formatWhen(job.started, locale)
              const finished = formatWhen(job.finished, locale)
              const waitingHere = groupID === "waiting"
              return (
                <li key={job.id} data-testid="tasks-job" className="rounded-card border border-subtle bg-surface p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="tasks-activity-toggle"
                      data-job-id={job.id}
                      data-control="toggle"
                      ref={(node) => { toggleRefs.current.set(job.id, node) }}
                      aria-expanded={expanded}
                      aria-controls={detailID}
                      aria-label={t("tasks.activity.toggle", { title: label })}
                      onClick={() => {
                        setExpandedID(expanded ? null : job.id)
                        setConfirmStopID(null)
                      }}
                      className="btn btn-ghost btn-xs min-w-0 max-w-full gap-1 pointer-coarse:min-h-11"
                    >
                      <ChevronDownIcon className={`size-3.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
                      <span className="min-w-0 break-words text-left text-sm font-medium normal-case">{label}</span>
                    </button>
                    <span data-testid="tasks-job-status" className="badge badge-sm">{statusLabel(job)}</span>
                    {ownSessionID ? (
                      <Link
                        to={`/c/${encodeURIComponent(ownSessionID)}`}
                        data-testid="tasks-job-session"
                        className="min-w-0 break-words text-sm link link-hover"
                      >
                        {t("tasks.activity.openConversation", { title: ownSession?.title || ownSessionID })}
                      </Link>
                    ) : null}
                  </div>

                  {expanded ? (
                    <div id={detailID} data-testid="tasks-activity-detail" className="mt-2 flex flex-col gap-2">
                      <div className="flex flex-wrap gap-x-4 text-xs text-muted">
                        {started ? <span>{t("tasks.jobs.started", { when: started })}</span> : null}
                        {finished ? <span>{t("tasks.jobs.finished", { when: finished })}</span> : null}
                      </div>

                      {parentID ? (
                        <p className="min-w-0 break-words text-sm text-secondary">
                          {t("tasks.activity.parent", { title: parentSession?.title || parentID })}{" "}
                          <Link
                            to={`/c/${encodeURIComponent(parentID)}`}
                            data-testid="tasks-activity-parent"
                            className="break-words link link-hover"
                          >
                            {t("tasks.activity.openParent", { title: parentSession?.title || parentID })}
                          </Link>
                        </p>
                      ) : null}

                      {job.status === "completed" ? (
                        <p role="status" data-testid="tasks-activity-unverified" className="text-sm text-secondary">
                          {t("tasks.activity.unverified")}
                        </p>
                      ) : null}
                      {job.status === "error" || job.status === "cancelled" ? (
                        <p className="text-sm text-secondary">{t("tasks.activity.errorInConversation")}</p>
                      ) : null}
                      {waitingHere ? (
                        <p className="text-sm text-secondary">
                          {t("tasks.activity.waitingApproval")}{" "}
                          <Link
                            to="/approvals"
                            data-testid="tasks-activity-approvals"
                            aria-label={t("tasks.activity.openApprovalsFor", { title: label })}
                            className="link link-hover"
                          >
                            {t("tasks.activity.openApprovals")}
                          </Link>
                        </p>
                      ) : null}

                      {steerID !== undefined ? (
                        <ActivitySteerControls
                          job={job}
                          label={label}
                          confirming={confirming}
                          busy={busyID !== null}
                          draft={drafts[job.id] ?? ""}
                          onDraftChange={(value) => setDrafts((current) => ({ ...current, [job.id]: value }))}
                          onStopRequest={() => setConfirmStopID(job.id)}
                          onStopConfirm={() => void stopTask(job)}
                          onStopCancel={() => {
                            setConfirmStopID(null)
                            setPendingFocus({ jobID: job.id, control: "stop" })
                          }}
                          onRedirectSend={() => void redirectTask(job)}
                          registerStop={(node) => { stopRefs.current.set(job.id, node) }}
                          registerConfirm={(node) => { confirmRefs.current.set(job.id, node) }}
                          registerCancel={(node) => { cancelRefs.current.set(job.id, node) }}
                          registerRedirect={(node) => { redirectRefs.current.set(job.id, node) }}
                          registerSend={(node) => { sendRefs.current.set(job.id, node) }}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
