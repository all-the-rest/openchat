import { useRef, useState, type Dispatch, type SetStateAction } from "react"
import type { McpServerTools, McpToolPolicy } from "@openchat/contracts"
import { api } from "../api/client"
import { isUnsupported, toolLoadError, type AppNotice } from "./errors"
import type { ToolRunView } from "./ToolInventory"
import { diffHasChanges, diffMcpTools, type ToolDiff } from "./toolDiff"

export type ToolsStatus = "idle" | "loading" | "ready" | "error"

/**
 * The detail panel's host-read state (#71): the lazy first load, the
 * approved snapshot a refresh diffs against, and the re-read (`sync`)
 * that converges detail/diff/run-states after the host moved under a
 * stale view. A failed sync is surfaced (panel status + inline retry);
 * a 501 from any read withdraws the capability via `learnUnsupported`.
 *
 * Epoch guard: a hard reset (the server left `connected`) bumps the
 * generation; every async completion captures its epoch before awaiting
 * and drops its result whole — no state, notices, or focus moves — when
 * the epoch has moved on, so nothing stale can resurrect after a reset.
 */
export function useToolSync(deps: {
  serverName: string
  busy: string | null
  beginBusy(control: string): void
  endBusy(): void
  learnUnsupported(): void
  setBanner(notice: AppNotice | null): void
  setNotice(notice: AppNotice | null): void
  setRunStates: Dispatch<SetStateAction<Record<string, ToolRunView>>>
}) {
  const [status, setStatus] = useState<ToolsStatus>("idle")
  const [detail, setDetail] = useState<McpServerTools | null>(null)
  const [diff, setDiff] = useState<ToolDiff | null>(null)
  const [snapshot, setSnapshot] = useState<McpToolPolicy[] | null>(null)
  const [syncFailed, setSyncFailed] = useState(false)
  const epochRef = useRef(0)
  const { serverName, busy, beginBusy, endBusy, learnUnsupported } = deps

  /** The generation a new action belongs to; compare after each await. */
  const captureEpoch = () => epochRef.current
  const isStale = (epoch: number) => epoch !== epochRef.current

  const resetInventory = () => {
    epochRef.current += 1
    setStatus("idle")
    setDetail(null)
    setDiff(null)
    setSnapshot(null)
    setSyncFailed(false)
  }

  /** Drops run outcomes whose tool vanished or whose fingerprint moved. */
  const pruneRunStates = (tools: readonly McpToolPolicy[]) => {
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    deps.setRunStates((current) => {
      const next: Record<string, ToolRunView> = {}
      for (const [name, state] of Object.entries(current)) {
        const tool = byName.get(name)
        if (tool === undefined) continue
        if (
          state.fingerprint !== undefined &&
          tool.fingerprint !== undefined &&
          state.fingerprint !== tool.fingerprint
        ) {
          continue
        }
        next[name] = state
      }
      return next
    })
  }

  const diffFromSnapshot = (tools: readonly McpToolPolicy[]): ToolDiff | null => {
    if (snapshot === null) return null
    const next = diffMcpTools(snapshot, tools)
    return diffHasChanges(next) ? next : null
  }

  const syncDetail = async (): Promise<McpServerTools | null> => {
    const epoch = captureEpoch()
    try {
      const fresh = await api.listMcpTools(serverName)
      if (isStale(epoch)) return null
      setDetail(fresh)
      setStatus("ready")
      setSyncFailed(false)
      deps.setNotice(null)
      setDiff(diffFromSnapshot(fresh.tools))
      pruneRunStates(fresh.tools)
      return fresh
    } catch (error) {
      if (isStale(epoch)) return null
      if (isUnsupported(error)) learnUnsupported()
      else {
        setSyncFailed(true)
        deps.setNotice({ key: "apps.tools.syncFailed" })
      }
      return null
    }
  }

  const retrySync = async () => {
    if (busy !== null) return
    beginBusy("retry:")
    try {
      await syncDetail()
    } finally {
      endBusy()
    }
  }

  /** The first-expand load (and its error-state retry). */
  const load = async (park: boolean) => {
    const epoch = captureEpoch()
    if (park) beginBusy("retry:")
    setStatus("loading")
    deps.setBanner(null)
    deps.setNotice(null)
    try {
      const fresh = await api.listMcpTools(serverName)
      if (isStale(epoch)) return
      setDetail(fresh)
      setStatus("ready")
      setSnapshot(fresh.tools)
      setSyncFailed(false)
    } catch (error) {
      if (isStale(epoch)) return
      if (isUnsupported(error)) {
        learnUnsupported()
        return
      }
      setStatus("error")
      deps.setBanner(toolLoadError(error))
    } finally {
      if (park) endBusy()
    }
  }

  return {
    status,
    detail,
    diff,
    snapshot,
    syncFailed,
    setDetail,
    setStatus,
    setDiff,
    setSnapshot,
    setSyncFailed,
    resetInventory,
    captureEpoch,
    isStale,
    pruneRunStates,
    diffFromSnapshot,
    syncDetail,
    retrySync,
    load,
  }
}
