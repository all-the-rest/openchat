import type { AgentInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { ApiError } from "../api/transport"

/** Mirrors the host cap in the contracts (`putAgentInstructionsRequestSchema`). */
export const MAX_INSTRUCTIONS_CHARS = 8000

function isUnsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
}

function retryAfterSeconds(error: unknown): number | undefined {
  return error instanceof ApiError && error.status === 429 ? (error.retryAfter ?? 60) : undefined
}

export interface AgentInstructionsState {
  agents: AgentInfo[] | null
  agentID: string
  selectAgent: (id: string) => void
  loaded: string | null
  draft: string
  setDraft: (value: string) => void
  unsupported: boolean
  agentsFailed: boolean
  loadFailed: boolean
  saveFailed: boolean
  retryAfter: number | undefined
  saved: boolean
  savedStale: boolean
  busy: boolean
  overLimit: boolean
  dirty: boolean
  /** Set after a settled save or a cancel: the text field lost focus. */
  pendingTextFocus: boolean
  consumePendingTextFocus: () => void
  /** Bumped whenever the stored text is (re)applied to the draft. */
  revision: number
  /** The ref the retry focus settle waits on. */
  retryInFlightRef: React.RefObject<boolean>
  /** Saves the React draft, or the text an island intent carried. */
  save: (typed?: string) => Promise<void>
  cancel: () => void
  retry: () => void
}

/**
 * Per-agent custom instructions state (#73), shared by the React editor and
 * the Rune parity island: the catalogue, the load, the save round-trip
 * (write, then re-read the sanitized text), the retry ticks and the dirty
 * gating. The focus lifecycle stays in the views.
 */
export function useAgentInstructions(): AgentInstructionsState {
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [agentID, setAgentID] = useState<string>("")
  const [loaded, setLoaded] = useState<string | null>(null)
  const [draft, setDraftState] = useState("")
  const [unsupported, setUnsupported] = useState(false)
  const [agentsFailed, setAgentsFailed] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  const [savedStale, setSavedStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingTextFocus, setPendingTextFocus] = useState(false)
  const [agentsTick, setAgentsTick] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)
  const [revision, setRevision] = useState(0)
  const retryInFlightRef = useRef(false)

  useEffect(() => {
    let active = true
    setAgentsFailed(false)
    void api
      .agents()
      .then((list) => {
        if (!active) return
        retryInFlightRef.current = false
        setAgents(list)
        setAgentsFailed(false)
        setAgentID((current) => current || list[0]?.id || "")
      })
      .catch(() => {
        if (!active) return
        retryInFlightRef.current = false
        setAgentsFailed(true)
      })
    return () => {
      active = false
    }
  }, [agentsTick])

  useEffect(() => {
    if (agentID.length === 0) return
    let active = true
    setLoaded(null)
    setLoadFailed(false)
    setUnsupported(false)
    setSaveFailed(false)
    setRetryAfter(undefined)
    setSaved(false)
    setSavedStale(false)
    void api
      .agentInstructions(agentID)
      .then((value) => {
        if (!active) return
        retryInFlightRef.current = false
        setLoaded(value.instructions)
        setDraftState(value.instructions)
        setRevision((current) => current + 1)
      })
      .catch((error: unknown) => {
        if (!active) return
        retryInFlightRef.current = false
        if (isUnsupported(error)) setUnsupported(true)
        else setLoadFailed(true)
      })
    return () => {
      active = false
    }
  }, [agentID, reloadTick])

  const overLimit = Array.from(draft).length > MAX_INSTRUCTIONS_CHARS
  const dirty = loaded !== null && draft !== loaded

  const setDraft = (value: string) => {
    setDraftState(value)
    setSaved(false)
    setSavedStale(false)
  }

  const save = async (typed?: string) => {
    // An island intent carries the draft it rendered: gate on that text, not
    // on the stale React draft.
    const value = typed ?? draft
    const changed = loaded !== null && value !== loaded
    const tooLong = Array.from(value).length > MAX_INSTRUCTIONS_CHARS
    if (busy || !changed || tooLong || agentID.length === 0) return
    setBusy(true)
    setSaveFailed(false)
    setRetryAfter(undefined)
    setSaved(false)
    setSavedStale(false)
    let settled = false
    try {
      await api.putAgentInstructions(agentID, value)
      try {
        // Re-read: the stored text is the host's sanitized answer, not the
        // draft as typed.
        const stored = await api.agentInstructions(agentID)
        setLoaded(stored.instructions)
        setDraftState(stored.instructions)
        setRevision((current) => current + 1)
        setSaved(true)
      } catch {
        // The write landed but the current text could not be reloaded:
        // say exactly that instead of claiming the save failed.
        setSavedStale(true)
      }
      settled = true
    } catch (error) {
      setRetryAfter(retryAfterSeconds(error))
      setSaveFailed(true)
    } finally {
      setBusy(false)
      // Save disables itself on success; focus would drop to <body>. Flag
      // the settle for the post-commit effect in the view (never while busy).
      if (settled) setPendingTextFocus(true)
    }
  }

  const cancel = () => {
    if (loaded === null) return
    setDraftState(loaded)
    setRevision((current) => current + 1)
    setSaveFailed(false)
    setRetryAfter(undefined)
    // Cancel disables itself via dirty=false: same post-commit restore as a
    // settled save, no rAF on a disabling target.
    setPendingTextFocus(true)
  }

  const retry = () => {
    retryInFlightRef.current = true
    if (agentsFailed) setAgentsTick((tick) => tick + 1)
    else setReloadTick((tick) => tick + 1)
  }

  return {
    agents,
    agentID,
    selectAgent: setAgentID,
    loaded,
    draft,
    setDraft,
    unsupported,
    agentsFailed,
    loadFailed,
    saveFailed,
    retryAfter,
    saved,
    savedStale,
    busy,
    overLimit,
    dirty,
    revision,
    pendingTextFocus,
    consumePendingTextFocus: useCallback(() => setPendingTextFocus(false), []),
    retryInFlightRef,
    save,
    cancel,
    retry,
  }
}
