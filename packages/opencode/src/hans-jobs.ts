import type {
  BackgroundJob,
  BackgroundJobKind,
  BackgroundJobStatus,
} from "@openchat/contracts"
import { asRecord, finiteNumber, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"

const JOB_KINDS: readonly BackgroundJobKind[] = ["shell", "subagent", "image"]

function jobKind(value: unknown): BackgroundJobKind | undefined {
  return typeof value === "string" && (JOB_KINDS as readonly string[]).includes(value)
    ? (value as BackgroundJobKind)
    : undefined
}

/** Hans finishes with `finished`/`failed`; the contract uses `completed`/`error`. */
function jobStatus(value: unknown): BackgroundJobStatus | undefined {
  switch (value) {
    case "running":
      return "running"
    case "finished":
    case "completed":
      return "completed"
    case "failed":
    case "error":
      return "error"
    case "cancelled":
    case "canceled":
      return "cancelled"
    default:
      return undefined
  }
}

function cleanTitle(value: unknown, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  if (clean.length === 0) return undefined
  return clean.length > 120 ? `${clean.slice(0, 120)}…` : clean
}

/**
 * Maps `GET /api/jobs` rows. Hans kinds `turn` and `automation` have no contract
 * kind (the contract only models shell/subagent/image), so those rows are
 * skipped rather than relabelled; `sessionId: null` becomes an empty string as
 * the contract requires. Unknown statuses are skipped too.
 */
/** Mirrors the `?limit=200` the adapter sends upstream. */
const MAX_JOBS = 200

export function normalizeJobs(raw: unknown, sanitize: Sanitize): BackgroundJob[] {
  if (!Array.isArray(raw)) return []
  const jobs: BackgroundJob[] = []
  for (const item of raw.slice(0, MAX_JOBS)) {
    const record = asRecord(item)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const kind = jobKind(record.kind)
    if (!kind) continue
    const status = jobStatus(record.status)
    if (!status) continue
    const rawSession = idText(record.sessionId) ?? idText(record.session_id)
    const job: BackgroundJob = {
      id,
      sessionID: rawSession ? sanitize(rawSession) : "",
      kind,
      status,
      started: finiteNumber(record.startedAt) ?? finiteNumber(record.started_at) ?? 0,
    }
    // Hans records a subagent job against the child session itself
    // (`agent.rs::job_begin`), so the positive child identification rides
    // along explicitly — the UI steers only rows that carry it.
    if (kind === "subagent" && job.sessionID.length > 0) {
      job.childSessionID = job.sessionID
    }
    const title = cleanTitle(record.label, sanitize)
    if (title !== undefined) job.title = title
    const finished = finiteNumber(record.endedAt) ?? finiteNumber(record.ended_at)
    if (finished !== undefined) job.finished = finished
    jobs.push(job)
  }
  return jobs
}
