import type { BackgroundJob, SessionInfo } from "@openchat/contracts"

/**
 * The Companion's own session and every conversation below it. Jobs are flat
 * rows, so the subtree is the only way to tell a Companion's delegated work
 * from unrelated workspace activity.
 */
export function companionSessionIDs(
  sessions: readonly SessionInfo[],
  rootSessionID: string,
): Set<string> {
  const ids = new Set([rootSessionID])
  let grew = true
  while (grew) {
    grew = false
    for (const session of sessions) {
      if (!session.parentID || !ids.has(session.parentID) || ids.has(session.id)) continue
      ids.add(session.id)
      grew = true
    }
  }
  return ids
}

export interface CompanionJobScope {
  /** Rows to render: the Companion's own jobs, else the whole workspace list. */
  jobs: BackgroundJob[]
  /** True when every shown row belongs to the Companion's session subtree. */
  scoped: boolean
}

/**
 * Scopes the shared jobs response to the Companion where the data allows it.
 * A job belongs to the Companion when it runs in the Companion's session
 * subtree (its own conversation, a delegated subagent, or a task's child).
 * When no row matches, the workspace list is shown unchanged and the caller
 * says so rather than pretending the Companion has no activity.
 */
export function scopeCompanionJobs(
  jobs: readonly BackgroundJob[],
  sessions: readonly SessionInfo[],
  rootSessionID: string,
): CompanionJobScope {
  const ids = companionSessionIDs(sessions, rootSessionID)
  const own = jobs.filter(
    (job) =>
      ids.has(job.sessionID) ||
      (job.childSessionID !== undefined && ids.has(job.childSessionID)),
  )
  return own.length > 0 ? { jobs: own, scoped: true } : { jobs: [...jobs], scoped: false }
}
