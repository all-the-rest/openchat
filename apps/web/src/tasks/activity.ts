import type { BackgroundJob, BackgroundJobStatus } from "@openchat/contracts"
import type { MessageKey } from "../i18n"

export const KIND_KEYS: Record<BackgroundJob["kind"], MessageKey> = {
  shell: "tasks.kind.shell",
  subagent: "tasks.kind.subagent",
  image: "tasks.kind.image",
}

export const STATUS_KEYS: Record<BackgroundJobStatus, MessageKey> = {
  running: "tasks.status.running",
  completed: "tasks.status.completed",
  error: "tasks.status.error",
  cancelled: "tasks.status.cancelled",
}

/**
 * Activity groups (#72) over the job states the backend actually supplies.
 * There is no host `waiting` job state: a running subagent task joins the
 * waiting group only when the approvals queue reports a pending request for
 * that task's own child conversation.
 */
export type ActivityGroupID = "waiting" | "running" | "done" | "failed"

export const GROUP_KEYS: Record<ActivityGroupID, MessageKey> = {
  waiting: "tasks.activity.waiting",
  running: "tasks.activity.runningGroup",
  done: "tasks.activity.done",
  failed: "tasks.activity.failed",
}

export const ACTIVITY_GROUP_ORDER: readonly ActivityGroupID[] = [
  "waiting",
  "running",
  "done",
  "failed",
]

/** The conversation the task itself runs in, when the row carries one. */
export function taskSessionID(job: BackgroundJob): string | undefined {
  const own =
    job.kind === "subagent" && job.childSessionID ? job.childSessionID : job.sessionID
  return own.length > 0 ? own : undefined
}

/**
 * Stop/redirect are per-session acts (interrupt / queued prompt into the
 * task conversation). They exist only for running subagent tasks positively
 * identified by `childSessionID`: adapters set it from the child's own
 * session (Hans) or the live subagent payload, and a row whose host omitted
 * it must never be steered by guessing the owning session.
 */
export function taskSteerSessionID(job: BackgroundJob): string | undefined {
  if (job.kind !== "subagent" || job.status !== "running") return undefined
  return job.childSessionID && job.childSessionID.length > 0
    ? job.childSessionID
    : undefined
}

/**
 * True when another row carries the same kind + title label, so the
 * accessible name must be disambiguated with the session id.
 */
export function jobLabelNeedsSessionSuffix(job: BackgroundJob, jobs: readonly BackgroundJob[]): boolean {
  const key = (row: BackgroundJob) => `${row.kind}\u0000${row.title ?? row.id}`
  return jobs.filter((row) => key(row) === key(job)).length > 1
}

/** Running jobs first, then newest; never mutate the caller's array. */
export function orderJobs(jobs: readonly BackgroundJob[]): BackgroundJob[] {
  const running = (job: BackgroundJob) => (job.status === "running" ? 1 : 0)
  return [...jobs].sort((left, right) => running(right) - running(left) || right.started - left.started)
}

/**
 * Where focus settles after a successful stop: the next row's toggle in
 * group order, or null (the caller falls back to the group heading).
 */
export function jobAfterStopped(
  groups: Record<ActivityGroupID, BackgroundJob[]>,
  jobID: string,
): string | null {
  const ordered = ACTIVITY_GROUP_ORDER.flatMap((groupID) => groups[groupID])
  const index = ordered.findIndex((job) => job.id === jobID)
  return index >= 0 ? (ordered[index + 1]?.id ?? null) : null
}

export function groupActivityJobs(
  jobs: readonly BackgroundJob[],
  waitingSessionIDs: ReadonlySet<string>,
): Record<ActivityGroupID, BackgroundJob[]> {
  const groups: Record<ActivityGroupID, BackgroundJob[]> = {
    waiting: [],
    running: [],
    done: [],
    failed: [],
  }
  for (const job of orderJobs(jobs)) {
    if (job.status === "running") {
      // Waiting is a positive cross-reference: only a subagent whose own
      // child conversation has a pending approval. Shell/image rows name
      // the owning session, so an approval there is not this job waiting.
      const waiting =
        job.kind === "subagent" &&
        job.childSessionID !== undefined &&
        job.childSessionID.length > 0 &&
        waitingSessionIDs.has(job.childSessionID)
      groups[waiting ? "waiting" : "running"].push(job)
    } else if (job.status === "completed") {
      groups.done.push(job)
    } else {
      groups.failed.push(job)
    }
  }
  return groups
}
