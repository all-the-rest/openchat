import { type CSSProperties } from "react"
import type {
  ApproveMcpToolsRequest,
  McpServerTools,
  McpToolMode,
  McpToolPolicy,
} from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { AppNotice } from "./errors"
import { ToolPolicyRow } from "./ToolPolicyRow"
import type { ToolRunOutcome } from "./ToolRunForm"
import { ToolReview } from "./ToolReview"
import type { ToolDiff } from "./toolDiff"

// Narrowest 262 pt tools-panel column: 320 px viewport − 32 pt `AppsPage`
// `px-4` − 2 pt `ServerRow` `border` − 24 pt `ServerRow` `px-3`, full width
// through `ServerTools` and `ToolInventory`.
// Mirrored in `tool_inventory_empty_copy.rs`: 18 columns = 14.56 pt/col ≥ one
// full-width 14 px glyph advance of `text-sm`.
const EMPTY_COLUMNS = 18
const EMPTY_LINE = 20 // --text-sm--line-height: 1.25rem
export const TOOL_INVENTORY_EMPTY_COPY_MIN_SEAT = 20
export const TOOL_INVENTORY_EMPTY_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `tool_inventory_empty_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function toolInventoryEmptyCopySeat(emptyText: string): number | null {
  const lines = Math.max(1, Math.ceil([...emptyText].length / EMPTY_COLUMNS))
  const required = EMPTY_LINE * lines
  return required > TOOL_INVENTORY_EMPTY_COPY_MAX_SEAT ? null : Math.max(TOOL_INVENTORY_EMPTY_COPY_MIN_SEAT, required)
}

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
  const emptyText = t("apps.tools.empty")
  const emptySeat = toolInventoryEmptyCopySeat(emptyText)
  const emptySeatStyle = { "--tool-inventory-empty-copy-seat": `${emptySeat ?? 0}px` } as CSSProperties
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
        <div
          className={emptySeat === null ? "" : "relative min-h-[var(--tool-inventory-empty-copy-seat)]"}
          style={emptySeatStyle}
        >
          <p className="text-sm text-muted break-words">{emptyText}</p>
          {emptySeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--tool-inventory-empty-copy-seat)]"
            >
              <RuneSurface
                island="openchat-tool-inventory-empty-copy"
                props={{ emptyText, seat: emptySeat }}
                className="h-[var(--tool-inventory-empty-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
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
