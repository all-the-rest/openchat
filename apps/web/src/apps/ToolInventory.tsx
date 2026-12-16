import type {
  ApproveMcpToolsRequest,
  McpServerTools,
  McpToolMode,
  McpToolPolicy,
} from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"
import { ToolPolicyRow } from "./ToolPolicyRow"
import type { ToolRunOutcome } from "./ToolRunForm"
import { ToolReview } from "./ToolReview"
import type { ToolDiff } from "./toolDiff"

/** The outcome a row may show: only the one its own fingerprint earned. */
export interface ToolRunView {
  outcome: ToolRunOutcome | null
  error: AppNotice | null
  fingerprint?: string
}

function runViewFor(states: Record<string, ToolRunView>, tool: McpToolPolicy): ToolRunView {
  const state = states[tool.name]
  if (state === undefined) return { outcome: null, error: null }
  if (
    state.fingerprint !== undefined &&
    tool.fingerprint !== undefined &&
    state.fingerprint !== tool.fingerprint
  ) {
    return { outcome: null, error: null }
  }
  return state
}

/**
 * The ready branch of the server detail (#71): the refresh control, the
 * inline review prompt for whatever still awaits approval, and one policy
 * row per tool in the last host read.
 */
export function ToolInventory({
  detail,
  diff,
  pendingTools,
  heading,
  busyAny,
  runStates,
  onRefresh,
  onApprove,
  onToggle,
  onMode,
  onRun,
}: {
  detail: McpServerTools
  diff: ToolDiff | null
  pendingTools: McpToolPolicy[]
  heading: string
  busyAny: boolean
  runStates: Record<string, ToolRunView>
  onRefresh(): void
  onApprove(input: ApproveMcpToolsRequest, control: string): void
  onToggle(tool: McpToolPolicy, enabled: boolean): void
  onMode(tool: McpToolPolicy, mode: McpToolMode): void
  onRun(tool: McpToolPolicy, args: Record<string, unknown>): void
}) {
  const t = useT()
  return (
    <>
      <div className="flex items-center justify-end">
        <h3 className="sr-only">{heading}</h3>
        <button
          type="button"
          data-tool-control="refresh:"
          disabled={busyAny}
          onClick={onRefresh}
          className="btn btn-sm pointer-coarse:min-h-11"
        >
          {t("apps.tools.refresh")}
        </button>
      </div>
      {pendingTools.length > 0 || diff !== null ? (
        <ToolReview diff={diff} pendingTools={pendingTools} busyAny={busyAny} onApprove={onApprove} />
      ) : null}
      {detail.tools.length === 0 ? (
        <p className="text-sm text-muted">{t("apps.tools.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="apps-tools-list">
          {detail.tools.map((tool) => {
            const view = runViewFor(runStates, tool)
            return (
              <ToolPolicyRow
                key={tool.name}
                tool={tool}
                busyAny={busyAny}
                runOutcome={view.outcome}
                runError={view.error}
                onToggle={onToggle}
                onMode={onMode}
                onRun={onRun}
              />
            )
          })}
        </ul>
      )}
    </>
  )
}
