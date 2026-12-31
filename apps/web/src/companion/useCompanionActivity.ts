import type { BackgroundJob } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"

export type CompanionActivityStatus = "loading" | "ready" | "error"

export interface CompanionActivityValue {
  jobs: BackgroundJob[]
  status: CompanionActivityStatus
  /** True when the last silent refresh failed and the rows may be stale. */
  stale: boolean
  /** Silent re-read for actions inside the activity list. */
  refresh: () => Promise<void>
  /** Explicit retry after a failed first read, from the header trigger. */
  retry: () => void
}

/**
 * The workspace job list behind the Companion header's activity control. It is
 * the same `GET /api/jobs` response `/tasks` renders, so both views agree; a
 * failed read keeps the control unavailable (or marks rows stale) instead of
 * pretending there is no activity.
 */
export function useCompanionActivity(): CompanionActivityValue {
  const [jobs, setJobs] = useState<BackgroundJob[]>([])
  const [status, setStatus] = useState<CompanionActivityStatus>("loading")
  const [stale, setStale] = useState(false)
  const generation = useRef(0)
  const sequence = useRef(0)
  const ready = useRef(false)

  const load = useCallback(async (silent: boolean): Promise<void> => {
    const generationAtStart = generation.current
    const request = ++sequence.current
    if (!silent) setStatus("loading")
    try {
      const rows = await api.jobs()
      if (generationAtStart !== generation.current || request !== sequence.current) return
      setJobs(rows)
      setStatus("ready")
      setStale(false)
      ready.current = true
    } catch {
      if (generationAtStart !== generation.current || request !== sequence.current) return
      if (silent && ready.current) {
        setStale(true)
      } else {
        ready.current = false
        setStatus("error")
        setStale(false)
      }
    }
  }, [])

  useEffect(() => {
    generation.current += 1
    void load(false)
    return () => {
      generation.current += 1
    }
  }, [load])

  const refresh = useCallback(async () => {
    if (ready.current) await load(true)
  }, [load])

  const retry = useCallback(() => {
    void load(false)
  }, [load])

  return { jobs, status, stale, refresh, retry }
}
