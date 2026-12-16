import { useEffect, useRef, useState } from "react"
import type { SessionInfo } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import {
  runningSubagentRuns,
  subagentRunTitle,
  subagentStatusKey,
  subagentStopSessionID,
  type SubagentRun,
} from "./subagent-runs"
import type { SubagentRunsValue } from "./useSubagentRuns"

type PendingFocus = { jobID: string; control: "stop" | "confirm" }

interface SubagentStatusPanelProps {
  state: SubagentRunsValue
  sessions: readonly SessionInfo[]
}

/**
 * Top-bar Status panel (#93): lists running subagents (with a positive child
 * session id) and stops one only through that child's session interrupt.
 * Stop asks inline, disables controls and announces while busy, never fakes a
 * stopped row, and refreshes the real job list after the host answers.
 */
export function SubagentStatusPanel({ state, sessions }: SubagentStatusPanelProps) {
  const t = useT()
  const [confirmStopID, setConfirmStopID] = useState<string | null>(null)
  const [busyID, setBusyID] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null)
  const stopRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const confirmRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const cancelRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const noticeRef = useRef<HTMLParagraphElement | null>(null)
  const runs = runningSubagentRuns(state.jobs, sessions)

  // Entering stop-confirm parks focus on its safe choice: Cancel.
  useEffect(() => {
    if (confirmStopID) cancelRefs.current.get(confirmStopID)?.focus()
  }, [confirmStopID])

  // Restore focus only when it was displaced to <body>/the parked notice;
  // a user who moved focus elsewhere keeps it.
  useEffect(() => {
    if (!pendingFocus || busyID !== null) return
    setPendingFocus(null)
    const active = document.activeElement
    const displaced =
      active === null || active === document.body || active === noticeRef.current
    if (!displaced) return
    if (pendingFocus.control === "stop") {
      const stop = stopRefs.current.get(pendingFocus.jobID)
      if (stop) stop.focus()
      else noticeRef.current?.focus()
    } else {
      confirmRefs.current.get(pendingFocus.jobID)?.focus()
    }
  }, [pendingFocus, busyID, runs])

  const stopRun = async (run: SubagentRun, title: string) => {
    const sessionID = subagentStopSessionID(run)
    if (sessionID === undefined || busyID !== null) return
    noticeRef.current?.focus()
    setBusyID(run.job.id)
    setBanner(null)
    setNotice(t("chat.subagents.stopping", { title }))
    try {
      try {
        await api.interrupt(sessionID)
      } catch {
        setNotice(null)
        setBanner(t("chat.subagents.stopFailed", { title }))
        setPendingFocus({ jobID: run.job.id, control: "confirm" })
        return
      }
      const refreshed = await state.refresh()
      setConfirmStopID(null)
      if (refreshed === null) {
        setNotice(null)
        setBanner(t("chat.subagents.stopRefreshFailed"))
      } else {
        // Never claim the run stopped just because the refresh succeeded:
        // only a terminal row proves it; a host may settle on a later poll.
        const job = refreshed.find((entry) => entry.id === run.job.id)
        setNotice(
          job?.status === "running"
            ? t("chat.subagents.stopRequested", { title })
            : t("chat.subagents.stopped", { title }),
        )
      }
      setPendingFocus({ jobID: run.job.id, control: "stop" })
    } finally {
      setBusyID(null)
    }
  }

  return (
    <div data-testid="subagent-status-content" className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{t("chat.subagents.heading")}</h2>
      {state.status === "loading" ? (
        <p
          role="status"
          data-testid="subagent-status-loading"
          className="flex items-center gap-2 text-sm text-muted"
        >
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("chat.subagents.loading")}
        </p>
      ) : state.status === "error" ? (
        <div className="flex flex-col items-start gap-2">
          <ErrorBanner message={t("chat.subagents.unavailable")} />
          <button
            type="button"
            data-testid="subagent-status-retry"
            onClick={() => void state.retry()}
            className="btn btn-sm pointer-coarse:min-h-11"
          >
            {t("chat.subagents.retry")}
          </button>
        </div>
      ) : (
        <>
          {state.stale ? (
            <p role="status" data-testid="subagent-status-stale" className="text-sm text-muted">
              {t("chat.subagents.stale")}
            </p>
          ) : null}
          {banner ? (
            <ErrorBanner message={banner} onDismiss={() => setBanner(null)} />
          ) : null}
          <p
            ref={noticeRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            data-testid="subagent-status-notice"
            className="text-sm text-muted"
          >
            {notice ?? ""}
          </p>
          {runs.length === 0 ? (
            <p data-testid="subagent-status-empty" className="text-sm text-muted">
              {t("chat.subagents.empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {runs.map((run) => {
                const title = subagentRunTitle(run, t("chat.subagents.genericTitle"))
                const confirming = confirmStopID === run.job.id
                const busy = busyID !== null
                const stopSessionID = subagentStopSessionID(run)
                return (
                  <li
                    key={run.job.id}
                    data-testid="subagent-status-row"
                    data-job-id={run.job.id}
                    className="rounded-card border border-subtle bg-surface p-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 break-words text-sm font-medium">{title}</span>
                      <span
                        data-testid="subagent-status-row-status"
                        className="badge badge-sm"
                      >
                        {t(subagentStatusKey(run.job.status))}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Link
                        to={`/c/${encodeURIComponent(run.childSessionID)}`}
                        aria-label={t("chat.subagents.openThreadFor", { title })}
                        className="link link-hover text-sm pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                      >
                        {t("chat.subagents.openThread")}
                      </Link>
                      {stopSessionID !== undefined && !confirming ? (
                        <button
                          type="button"
                          data-testid="subagent-status-stop"
                          data-job-id={run.job.id}
                          ref={(node) => {
                            stopRefs.current.set(run.job.id, node)
                          }}
                          disabled={busy}
                          onClick={() => setConfirmStopID(run.job.id)}
                          className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                        >
                          {t("chat.subagents.stop", { title })}
                        </button>
                      ) : null}
                    </div>
                    {confirming ? (
                      <div className="mt-2 flex flex-col gap-2">
                        <span
                          data-testid="subagent-status-stop-note"
                          className="text-sm text-secondary"
                        >
                          {t("chat.subagents.stopNote")}
                        </span>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            data-testid="subagent-status-stop-confirm"
                            data-job-id={run.job.id}
                            ref={(node) => {
                              confirmRefs.current.set(run.job.id, node)
                            }}
                            disabled={busy}
                            onClick={() => void stopRun(run, title)}
                            className="btn btn-error btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                          >
                            {t("chat.subagents.stopConfirm", { title })}
                          </button>
                          <button
                            type="button"
                            data-testid="subagent-status-stop-cancel"
                            data-job-id={run.job.id}
                            ref={(node) => {
                              cancelRefs.current.set(run.job.id, node)
                            }}
                            disabled={busy}
                            onClick={() => {
                              setConfirmStopID(null)
                              setPendingFocus({ jobID: run.job.id, control: "stop" })
                            }}
                            className="btn btn-ghost btn-xs min-w-0 max-w-full whitespace-normal break-words pointer-coarse:min-h-11"
                          >
                            {t("chat.subagents.stopCancel", { title })}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
