import type { BackgroundJob, BackgroundJobStatus, SessionInfo } from "@openchat/contracts"
import type { Locale, MessageKey } from "../i18n"
import { formatDuration } from "../lib/format"

/** Jobs have no push lifecycle events, so the chat re-reads them on a timer. */
export const SUBAGENT_POLL_INTERVAL_MS = 5_000

export interface SubagentRun {
  job: BackgroundJob
  /** Positive child conversation id; the only safe stop/thread target. */
  childSessionID: string
  childTitle?: string
}

const STATUS_KEYS: Record<BackgroundJobStatus, MessageKey> = {
  running: "chat.subagents.status.running",
  completed: "chat.subagents.status.completed",
  error: "chat.subagents.status.error",
  cancelled: "chat.subagents.status.cancelled",
}

function trimmed(value: string | undefined): string | undefined {
  const text = value?.trim()
  return text && text.length > 0 ? text : undefined
}

function runOf(job: BackgroundJob, sessions: readonly SessionInfo[]): SubagentRun | null {
  if (job.kind !== "subagent") return null
  const childSessionID = job.childSessionID
  if (!childSessionID || childSessionID.length === 0) return null
  const child = sessions.find((session) => session.id === childSessionID)
  const childTitle = trimmed(child?.title)
  return {
    job,
    childSessionID,
    ...(childTitle === undefined ? {} : { childTitle }),
  }
}

function orderRuns(runs: SubagentRun[]): SubagentRun[] {
  return runs.sort((left, right) => {
    const byStarted = left.job.started - right.job.started
    if (byStarted !== 0) return byStarted
    return left.job.id < right.job.id ? -1 : left.job.id > right.job.id ? 1 : 0
  })
}

/**
 * Transcript rows are a parent chat's delegated runs. The child session row
 * must positively point at the current chat through `parentID`; an absent
 * child row or an owning-session guess is never enough.
 */
export function selectSubagentRuns(
  jobs: readonly BackgroundJob[],
  sessionID: string,
  sessions: readonly SessionInfo[],
): SubagentRun[] {
  const children = new Map(
    sessions
      .filter((session) => session.parentID === sessionID)
      .map((session) => [session.id, session]),
  )
  const runs: SubagentRun[] = []
  for (const job of jobs) {
    if (job.kind !== "subagent" || !job.childSessionID) continue
    const child = children.get(job.childSessionID)
    if (!child) continue
    const childTitle = trimmed(child.title)
    runs.push({
      job,
      childSessionID: job.childSessionID,
      ...(childTitle === undefined ? {} : { childTitle }),
    })
  }
  return orderRuns(runs)
}

/** Running subagent rows with a positive child conversation for the Status panel. */
export function runningSubagentRuns(
  jobs: readonly BackgroundJob[],
  sessions: readonly SessionInfo[],
): SubagentRun[] {
  const runs: SubagentRun[] = []
  for (const job of jobs) {
    if (job.kind !== "subagent" || job.status !== "running") continue
    const run = runOf(job, sessions)
    if (run) runs.push(run)
  }
  return orderRuns(runs)
}

/** Row title: job title, then the child chat title, then the localized fallback. */
export function subagentRunTitle(run: SubagentRun, fallback: string): string {
  return trimmed(run.job.title) ?? trimmed(run.childTitle) ?? fallback
}

/** Defensive status label mapping for a row's host-supplied status. */
export function subagentStatusKey(status: BackgroundJobStatus | string): MessageKey {
  return (STATUS_KEYS as Partial<Record<string, MessageKey>>)[status] ?? "chat.subagents.status.unknown"
}

/**
 * The only safe stop target is a running subagent job's own child session
 * (never the owning parent / sessionID). Matches the Activity steer rule.
 */
export function subagentStopSessionID(run: SubagentRun): string | undefined {
  if (run.job.kind !== "subagent" || run.job.status !== "running") return undefined
  return run.childSessionID.length > 0 ? run.childSessionID : undefined
}

/**
 * Running rows read the current clock; terminal rows use only `finished`
 * (absent `finished` yields no duration instead of a fabricated one).
 */
export function subagentRunDuration(
  job: BackgroundJob,
  now: number,
  locale: Locale,
): string | null {
  if (!Number.isFinite(job.started)) return null
  if (job.status === "running") {
    const end = Number.isFinite(now) ? Math.max(now, job.started) : job.started
    return formatDuration(job.started, end, locale)
  }
  if (typeof job.finished !== "number" || !Number.isFinite(job.finished)) return null
  return formatDuration(job.started, job.finished, locale)
}
