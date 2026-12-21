import { useEffect, useId, useRef, useState } from "react"
import type {
  AppServer,
  ApproveMcpToolsRequest,
  McpServerTools,
  McpToolMode,
  McpToolPolicy,
  SetMcpToolPolicyRequest,
} from "@openchat/contracts"
import { api, ApiError } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { ChevronDownIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import type { McpAdminCapability } from "./capabilities"
import {
  isConflict,
  isUnsupported,
  toolApproveError,
  toolModeError,
  toolRefreshError,
  toolRunError,
  toolToggleError,
  type AppNotice,
} from "./errors"
import { ToolInventory, type ToolRunView } from "./ToolInventory"
import { diffHasChanges, diffMcpTools } from "./toolDiff"
import { formatToolRunResult } from "./toolRunFormLogic"
import { useToolPanelFocus } from "./useToolPanelFocus"
import { useToolSync } from "./useToolSync"

/**
 * Expandable per-server tool detail (#71), following the ScheduleRuns
 * precedent: the panel loads lazily on first expand and the result stays
 * cached in this row, so collapse/re-expand never refetches. Every action
 * replaces local state only from the host's answer (the refreshed detail
 * or policy row the BFF returns) — never from an optimistic guess — and
 * parks focus on the panel status while its own control is disabled, then
 * restores it to the same control (or the panel) at settle. A host that
 * answers `unsupported` loses the affordance for the session, exactly like
 * the add dialog's learned capability; a host without the capability never
 * renders the toggle at all (capabilities map), so no fake empty list can
 * appear.
 */
export function ServerTools({
  server,
  serverLabel,
  onUnsupported,
}: {
  server: AppServer
  serverLabel: string
  onUnsupported(capability: McpAdminCapability): void
}) {
  const t = useT()
  const panelID = useId()
  const [expanded, setExpanded] = useState(false)
  const [banner, setBanner] = useState<AppNotice | null>(null)
  const [notice, setNotice] = useState<AppNotice | null>(null)
  const [runStates, setRunStates] = useState<Record<string, ToolRunView>>({})
  const toggleRef = useRef<HTMLButtonElement>(null)
  const { busy, panelRef, statusRef, beginBusy, endBusy } = useToolPanelFocus()

  /** The capability is withdrawn: park focus on the row badge, then unmount. */
  const learnUnsupported = () => {
    // The panel may already be collapsed (unmounted) when a busy action
    // settles unsupported; the toggle lives in the same row either way.
    const root = panelRef.current?.closest("li") ?? toggleRef.current?.closest("li")
    root?.querySelector<HTMLElement>('[data-testid="apps-server-status"]')?.focus()
    onUnsupported("listTools")
  }

  const {
    status,
    detail,
    diff,
    syncFailed,
    setDetail,
    setStatus,
    setDiff,
    setSnapshot,
    resetInventory,
    captureEpoch,
    isStale,
    pruneRunStates,
    diffFromSnapshot,
    syncDetail,
    retrySync,
    load,
  } = useToolSync({
    serverName: server.name,
    busy,
    beginBusy,
    endBusy,
    learnUnsupported,
    setBanner,
    setNotice,
    setRunStates,
  })

  // Leaving `connected` (disconnect, removal, re-add) ends this panel's
  // epoch: collapse and drop every cached read so nothing stale survives.
  // In-flight completions from the old epoch drop whole (epoch guard in
  // useToolSync + the checks below). Focus inside the collapsing panel
  // moves to the always-mounted expand toggle instead of <body>.
  useEffect(() => {
    if (server.status === "connected") return
    const active = document.activeElement
    const focusInside =
      panelRef.current !== null &&
      active instanceof Node &&
      panelRef.current.contains(active)
    setExpanded(false)
    resetInventory()
    setRunStates({})
    setBanner(null)
    setNotice(null)
    if (focusInside) toggleRef.current?.focus()
  }, [server.status])

  const isNotFound = (error: unknown): boolean =>
    error instanceof ApiError && error.status === 404

  const clearRunState = (toolName: string) => {
    setRunStates((current) => {
      if (!(toolName in current)) return current
      const next = { ...current }
      delete next[toolName]
      return next
    })
  }

  const toggleExpand = () => {
    const next = !expanded
    setExpanded(next)
    if (next && status === "idle") void load(false)
  }

  const mergePolicy = (policy: McpToolPolicy) => {
    setDetail((current) =>
      current === null
        ? current
        : { ...current, tools: current.tools.map((t) => (t.name === policy.name ? policy : t)) },
    )
  }

  const handleActionError = (error: unknown, noticeFor: AppNotice): boolean => {
    if (isUnsupported(error)) {
      learnUnsupported()
      return true
    }
    setBanner(noticeFor)
    return false
  }

  const patchTool = async (
    tool: McpToolPolicy,
    patch: SetMcpToolPolicyRequest,
    control: string,
    noticeFor: (error: unknown) => AppNotice,
  ) => {
    if (busy !== null) return
    const epoch = captureEpoch()
    beginBusy(control)
    setBanner(null)
    setNotice(null)
    try {
      const policy = await api.setMcpToolPolicy(server.name, tool.name, patch)
      if (isStale(epoch)) return
      mergePolicy(policy)
      clearRunState(tool.name)
      if (patch.mode !== undefined) setNotice({ key: "apps.tools.modeSaved" })
    } catch (error) {
      if (isStale(epoch)) return
      if (handleActionError(error, noticeFor(error))) return
      // A raced host state (tool gone, or a 409 on a stale row) re-reads.
      if (isNotFound(error) || isConflict(error)) await syncDetail()
    } finally {
      endBusy()
    }
  }

  const onToggle = (tool: McpToolPolicy, enabled: boolean) =>
    patchTool(tool, { enabled }, `toggle:${tool.name}`, toolToggleError)
  const onMode = (tool: McpToolPolicy, mode: McpToolMode) =>
    patchTool(tool, { mode }, `mode:${tool.name}`, toolModeError)

  const onRefresh = async () => {
    if (busy !== null || detail === null) return
    const before = detail.tools
    const epoch = captureEpoch()
    beginBusy("refresh:")
    setBanner(null)
    setNotice(null)
    try {
      const fresh = await api.refreshMcpTools(server.name)
      if (isStale(epoch)) return
      const changes = diffMcpTools(before, fresh.tools)
      const hasChanges = diffHasChanges(changes)
      setSnapshot(before)
      setDiff(hasChanges ? changes : null)
      setRunStates({})
      setDetail(fresh)
      setStatus("ready")
      setNotice(
        hasChanges
          ? {
              key: "apps.tools.refreshChanged",
              vars: {
                count: changes.added.length + changes.changed.length + changes.removed.length,
              },
            }
          : { key: "apps.tools.refreshSame" },
      )
    } catch (error) {
      if (!isStale(epoch)) handleActionError(error, toolRefreshError(error))
    } finally {
      endBusy()
    }
  }

  const onApprove = async (input: ApproveMcpToolsRequest, control: string) => {
    if (busy !== null) return
    const epoch = captureEpoch()
    beginBusy(control)
    setBanner(null)
    setNotice(null)
    try {
      const fresh = await api.approveMcpTools(server.name, input)
      if (isStale(epoch)) return
      setDetail(fresh)
      setStatus("ready")
      // While anything still awaits review the snapshot stays put and
      // the diff is recomputed against it; once nothing does, the
      // approved snapshot has advanced to the fresh read and the diff
      // groups clear.
      if (fresh.tools.some((tool) => tool.pending)) {
        setDiff(diffFromSnapshot(fresh.tools))
      } else {
        setSnapshot(fresh.tools)
        setDiff(null)
      }
      pruneRunStates(fresh.tools)
      setNotice({ key: "apps.tools.approved" })
    } catch (error) {
      if (!isStale(epoch)) handleActionError(error, toolApproveError(error))
    } finally {
      endBusy()
    }
  }

  const onRun = async (tool: McpToolPolicy, args: Record<string, unknown>) => {
    if (busy !== null) return
    const epoch = captureEpoch()
    beginBusy(`run:${tool.name}`)
    setBanner(null)
    setNotice(null)
    setRunStates((current) => ({
      ...current,
      [tool.name]: { outcome: null, error: null, fingerprint: tool.fingerprint },
    }))
    try {
      // No `approved` is ever sent from here: an ask-mode run is answered
      // by the host's approval surface (#73), not by this page claiming
      // approval on the owner's behalf.
      const result = await api.runMcpTool(server.name, tool.name, { arguments: args })
      if (isStale(epoch)) return
      setRunStates((current) => ({
        ...current,
        [tool.name]: {
          outcome: formatToolRunResult(result.result),
          error: null,
          fingerprint: tool.fingerprint,
        },
      }))
    } catch (error) {
      if (isStale(epoch)) return
      if (isUnsupported(error)) {
        learnUnsupported()
        return
      }
      const fail = (mode: string, fingerprint?: string) =>
        setRunStates((current) => ({
          ...current,
          [tool.name]: { outcome: null, error: toolRunError(error, mode), fingerprint },
        }))
      // The local mode may be stale: a refusal re-reads the inventory and
      // the wording follows the refreshed row when the re-read succeeds
      // (the local mode is only the fallback). A vanished tool loses its
      // run state and is named in the panel status.
      if (isConflict(error) || isNotFound(error)) {
        const fresh = await syncDetail()
        if (isStale(epoch)) return
        const row = fresh?.tools.find((candidate) => candidate.name === tool.name)
        if (fresh !== null && row === undefined) {
          clearRunState(tool.name)
          setNotice({ key: "apps.tools.toolGone", vars: { tool: tool.name } })
        } else if (row !== undefined) {
          fail(row.mode, row.fingerprint)
        } else {
          fail(tool.mode, tool.fingerprint)
        }
      } else {
        fail(tool.mode, tool.fingerprint)
      }
    } finally {
      endBusy()
    }
  }

  const pendingTools = detail ? detail.tools.filter((tool) => tool.pending) : []
  const statusText = busy !== null ? t("apps.tools.working") : notice ? t(notice.key, notice.vars) : ""

  return (
    <div className="mt-1">
      <button
        ref={toggleRef}
        type="button"
        data-testid="apps-tools-toggle"
        aria-expanded={expanded}
        aria-controls={panelID}
        aria-label={t("apps.tools.toggleFor", { server: serverLabel })}
        onClick={toggleExpand}
        className="btn btn-ghost btn-xs gap-1"
      >
        <ChevronDownIcon
          className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
        {t("apps.tools.toggle")}
      </button>

      {expanded ? (
        <div
          ref={panelRef}
          id={panelID}
          tabIndex={-1}
          data-testid="apps-tools-panel"
          className="mt-2 flex flex-col gap-2"
        >
          <p
            ref={statusRef}
            tabIndex={-1}
            role="status"
            aria-live="polite"
            data-testid="apps-tools-status"
            className="min-h-5 text-sm text-muted"
          >
            {statusText}
          </p>
          {syncFailed ? (
            <div>
              <button
                type="button"
                data-tool-control="retry:"
                disabled={busy !== null}
                onClick={() => void retrySync()}
                className="btn btn-sm"
              >
                {t("apps.retry")}
              </button>
            </div>
          ) : null}
          {banner ? <ErrorBanner message={t(banner.key, banner.vars)} /> : null}
          {status === "loading" ? (
            <div role="status" className="flex items-center gap-2 text-sm text-muted">
              <span className="loading loading-spinner loading-sm" aria-hidden="true" />
              {t("apps.tools.loading")}
            </div>
          ) : status === "error" ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted">{t("apps.tools.loadFailed")}</p>
              <button
                type="button"
                data-tool-control="retry:"
                disabled={busy !== null}
                onClick={() => void load(true)}
                className="btn btn-sm"
              >
                {t("apps.retry")}
              </button>
            </div>
          ) : detail ? (
            <ToolInventory
              detail={detail}
              diff={diff}
              pendingTools={pendingTools}
              heading={t("apps.tools.toggleFor", { server: serverLabel })}
              busyAny={busy !== null}
              runStates={runStates}
              onRefresh={() => void onRefresh()}
              onApprove={(input, control) => void onApprove(input, control)}
              onToggle={(row, enabled) => void onToggle(row, enabled)}
              onMode={(row, mode) => void onMode(row, mode)}
              onRun={(row, args) => void onRun(row, args)}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
