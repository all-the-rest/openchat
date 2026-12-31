import type { PendingApprovalsResponse } from "@openchat/contracts"
import { useSyncExternalStore } from "react"
import { api } from "../api/client"

/**
 * Polling interval of the approval queue and the sidebar badge (#73). The
 * host has no cross-session pending event the browser could subscribe to
 * without a new stream, so both surfaces share one module-level store that
 * re-reads the bounded BFF aggregation every 30 s — a single timer/fan-out
 * regardless of how many surfaces are mounted (the badge and the queue
 * page used to poll independently, doubling the aggregation fan-out).
 * Documented in `docs/implementation/39-approvals.md`.
 */
export const APPROVALS_POLL_MS = 30_000

export interface PendingApprovalsValue {
  data: PendingApprovalsResponse | null
  loading: boolean
  failed: boolean
  reload(): Promise<void>
}

interface StoreState {
  data: PendingApprovalsResponse | null
  loading: boolean
  failed: boolean
}

function textOr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback
}

/** Host-reported timestamps are kept only when finite and positive (#110). */
function timestampOr(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined
}

/**
 * Deep-normalizes one queue answer (fix-round item 4): rows missing the
 * contract's required string fields (`id`/`sessionID`/`tool` for requests,
 * `id`/`sessionID` for handoffs) are dropped, `resources` is coerced to an
 * array of strings, `action` is string-guarded, request timestamps are kept
 * only when they are finite positive numbers (never defaulted), and a
 * top-level malformed answer (not an object, or `requests` not an array)
 * throws so the store reports an error state instead of pretending the queue
 * is empty.
 */
export function normalizePendingApprovals(raw: unknown): PendingApprovalsResponse {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("malformed approvals response")
  }
  const record = raw as Record<string, unknown>
  if (!Array.isArray(record.requests)) {
    throw new Error("malformed approvals response")
  }
  const requests = record.requests.flatMap((row) => {
    if (row === null || typeof row !== "object") return []
    const r = row as Record<string, unknown>
    if (
      typeof r.id !== "string" || r.id.length === 0 ||
      typeof r.sessionID !== "string" || r.sessionID.length === 0 ||
      typeof r.tool !== "string" || r.tool.length === 0
    ) {
      return []
    }
    const createdAt = timestampOr(r.createdAt)
    const expiresAt = timestampOr(r.expiresAt)
    return [{
      id: r.id,
      sessionID: r.sessionID,
      tool: r.tool,
      action: textOr(r.action),
      resources: Array.isArray(r.resources)
        ? r.resources.filter((v): v is string => typeof v === "string")
        : [],
      sessionTitle: textOr(r.sessionTitle),
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    }]
  })
  const handoffs = (Array.isArray(record.handoffs) ? record.handoffs : []).flatMap((row) => {
    if (row === null || typeof row !== "object") return []
    const r = row as Record<string, unknown>
    if (
      typeof r.id !== "string" || r.id.length === 0 ||
      typeof r.sessionID !== "string" || r.sessionID.length === 0
    ) {
      return []
    }
    return [{
      id: r.id,
      sessionID: r.sessionID,
      ruleID: textOr(r.ruleID),
      tool: textOr(r.tool),
      status: textOr(r.status, "pending"),
      detail: r.detail ?? null,
      createdAt: typeof r.createdAt === "number" ? r.createdAt : 0,
      handledAt: typeof r.handledAt === "number" ? r.handledAt : null,
      sessionTitle: textOr(r.sessionTitle),
    }]
  })
  return {
    requests,
    handoffs,
    sessionsChecked: typeof record.sessionsChecked === "number" ? record.sessionsChecked : 0,
    sessionsFailed: typeof record.sessionsFailed === "number" ? record.sessionsFailed : 0,
    truncated: record.truncated === true,
    handoffsSupported: record.handoffsSupported === true,
  }
}

let state: StoreState = { data: null, loading: true, failed: false }
const listeners = new Set<() => void>()
let timer: number | undefined
let inFlight: Promise<void> | null = null
let queued = false
let epoch = 0

function emit(): void {
  for (const listener of listeners) listener()
}

function setState(next: StoreState): void {
  state = next
  emit()
}

function runFetch(): Promise<void> {
  if (inFlight !== null) {
    // Queue exactly one follow-up fetch instead of dropping the reload;
    // the returned promise is the loop's, so it resolves only after the
    // queued re-read has settled too.
    queued = true
    return inFlight
  }
  const myEpoch = epoch
  let promise: Promise<void> = Promise.resolve()
  promise = (async () => {
    try {
      do {
        queued = false
        try {
          const next = normalizePendingApprovals(await api.pendingApprovals())
          if (myEpoch === epoch) setState({ data: next, loading: false, failed: false })
        } catch {
          // A failed tick keeps the last known queue visible (`failed`
          // marks it stale); only a queue that never loaded is a hard
          // failure state.
          if (myEpoch === epoch) setState({ data: state.data, loading: false, failed: true })
        }
      } while (queued && myEpoch === epoch)
    } finally {
      if (inFlight === promise) inFlight = null
    }
  })()
  inFlight = promise
  return promise
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    void runFetch()
    timer = window.setInterval(() => void runFetch(), APPROVALS_POLL_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      if (timer !== undefined) window.clearInterval(timer)
      timer = undefined
      // Last surface gone: invalidate any in-flight poll and reset, so a
      // remount starts from a fresh read instead of another surface's data.
      epoch += 1
      queued = false
      inFlight = null
      state = { data: null, loading: true, failed: false }
    }
  }
}

function getSnapshot(): StoreState {
  return state
}

/**
 * The shared approvals store: the sidebar badge and the queue page observe
 * the same state, so a decision on the page updates the badge through the
 * same re-read. `reload()` forces a fetch (queued behind an in-flight one)
 * and resolves with the settled state.
 */
export function usePendingApprovals(): PendingApprovalsValue {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return {
    data: snapshot.data,
    loading: snapshot.loading,
    failed: snapshot.failed,
    reload: runFetch,
  }
}
