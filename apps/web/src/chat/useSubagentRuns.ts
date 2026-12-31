import type { BackgroundJob } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { SUBAGENT_POLL_INTERVAL_MS } from "./subagent-runs"

export type SubagentRunsStatus = "loading" | "ready" | "error"

export interface SubagentRunsValue {
  jobs: BackgroundJob[]
  status: SubagentRunsStatus
  /** True when the last silent refresh failed and rows may be stale. */
  stale: boolean
  /** Re-read now (used after Stop); resolves the fresh rows, or null if no update landed. */
  refresh: () => Promise<BackgroundJob[] | null>
  /** Manual recovery from the initial error state. */
  retry: () => Promise<boolean>
}

/**
 * Background job list for the chat's subagent runs (#93). Polls every 5 s
 * while a chat is open, resets on a chat switch, drops stale-session and
 * out-of-order responses, keeps rows with a stale note when a silent reload
 * fails, and surfaces an initial failure as unavailable.
 */
export function useSubagentRuns(sessionID: string): SubagentRunsValue {
  const [jobs, setJobs] = useState<BackgroundJob[]>([])
  const [status, setStatus] = useState<SubagentRunsStatus>("loading")
  const [stale, setStale] = useState(false)
  const generation = useRef(0)
  const sequence = useRef(0)
  const inFlight = useRef(0)
  const ready = useRef(false)

  const load = useCallback(
    async (gen: number, silent: boolean, poll = false): Promise<BackgroundJob[] | null> => {
      // A poll never supersedes an in-flight initial load, retry or Stop refresh.
      if (poll && inFlight.current > 0) return null
      const requestSequence = ++sequence.current
      inFlight.current += 1
      if (!silent) setStatus("loading")
      try {
        const rows = await api.jobs()
        if (gen !== generation.current || requestSequence !== sequence.current) return null
        setJobs(rows)
        setStatus("ready")
        setStale(false)
        ready.current = true
        return rows
      } catch {
        if (gen !== generation.current || requestSequence !== sequence.current) return null
        if (silent && ready.current) {
          setStale(true)
        } else {
          ready.current = false
          setStatus("error")
          setStale(false)
        }
        return null
      } finally {
        inFlight.current -= 1
      }
    },
    [],
  )

  useEffect(() => {
    generation.current += 1
    const gen = generation.current
    ready.current = false
    setJobs([])
    setStatus("loading")
    setStale(false)
    void load(gen, false)
    const timer = setInterval(() => {
      if (ready.current) void load(gen, true, true)
    }, SUBAGENT_POLL_INTERVAL_MS)
    return () => {
      clearInterval(timer)
      generation.current += 1
    }
  }, [sessionID, load])

  const refresh = useCallback(
    () => load(generation.current, true),
    [load],
  )
  const retry = useCallback(
    async () => (await load(generation.current, false)) !== null,
    [load],
  )

  return { jobs, status, stale, refresh, retry }
}
