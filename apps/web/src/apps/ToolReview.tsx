import { useId } from "react"
import type { ApproveMcpToolsRequest, McpToolPolicy } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { ToolDiff } from "./toolDiff"

// Narrowest copy column: 320 px viewport − 32 pt AppsPage `px-4` − 2 pt
// ServerList `<li>` border − 24 pt `li px-3` − 2 pt review section border −
// 24 pt review `px-3` = 236 pt. 18 conservative code-point columns leave
// 13.1 pt per glyph at 14 px `text-sm` (10.5 pt em). Mirrored in
// `tools_review_copy.rs`.
const HEADING_COLUMNS = 18
const BODY_COLUMNS = 18
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const COPY_GAP = 8 // flex-col gap-2
const MIN_SEAT = 48
const MAX_SEAT = 280

/** Exact canvas height mirrored by `host_seat` in `tools_review_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function toolsReviewCopySeat(headingText: string, bodyText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + COPY_GAP + BODY_LINE * lines(bodyText, BODY_COLUMNS)
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

function DiffGroup({
  title,
  items,
  withDescription,
}: {
  title: string
  items: McpToolPolicy[]
  withDescription: boolean
}) {
  const t = useT()
  if (items.length === 0) return null
  return (
    <div>
      <h4 className="text-sm font-medium">{title}</h4>
      <ul className="flex flex-col gap-0.5">
        {items.map((tool) => (
          <li key={tool.name} data-testid="apps-tools-diff-item" className="text-sm">
            <span className="font-medium break-all">{tool.name}</span>
            {withDescription && tool.description ? (
              <span className="min-w-0 break-words text-muted"> — {tool.description}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * The inline review prompt of the tool detail (#71): after a refresh whose
 * live set differs from the approved snapshot, the added/changed/removed
 * groups are listed, and every tool the host still flags pending-review
 * carries its own explicit owner approval (or the bulk approve). Approving
 * clears the pending flag only — the copy says so, and the tools stay
 * disabled until enabled separately. Inline rather than a modal: the
 * inventory stays visible beside the decision and no focus trap is needed.
 */
export function ToolReview({
  diff,
  pendingTools,
  busyAny,
  onApprove,
}: {
  diff: ToolDiff | null
  pendingTools: McpToolPolicy[]
  busyAny: boolean
  onApprove(input: ApproveMcpToolsRequest, control: string): void
}) {
  const t = useT()
  const headingID = useId()
  // A pure-removal refresh has nothing to approve: say so instead of
  // showing the approval prompt over an empty pending list.
  const onlyRemoved =
    diff !== null &&
    diff.added.length === 0 &&
    diff.changed.length === 0 &&
    diff.removed.length > 0 &&
    pendingTools.length === 0
  const headingText = t("apps.tools.reviewTitle")
  const bodyText = t(onlyRemoved ? "apps.tools.removedBody" : "apps.tools.reviewBody")
  const seat = toolsReviewCopySeat(headingText, bodyText)
  return (
    <section
      aria-labelledby={headingID}
      data-testid="apps-tools-review"
      className="flex flex-col gap-2 rounded-row border border-subtle bg-app px-3 py-2"
    >
      <div
        className={seat === null ? "flex flex-col gap-2" : "relative flex flex-col gap-2"}
        style={seat === null ? undefined : { height: `${seat}px` }}
      >
        <h3 id={headingID} className="break-words text-sm font-semibold">
          {headingText}
        </h3>
        <p className="break-words text-sm text-secondary">{bodyText}</p>
        {seat === null ? null : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-tools-review-copy"
              props={{ headingText, bodyText, seat }}
              className="h-full w-full"
            />
          </div>
        )}
      </div>
      {diff ? (
        <div className="flex flex-col gap-2">
          <DiffGroup title={t("apps.tools.added")} items={diff.added} withDescription={false} />
          <DiffGroup
            title={t("apps.tools.changed")}
            items={diff.changed}
            withDescription
          />
          <DiffGroup
            title={t("apps.tools.removed")}
            items={diff.removed}
            withDescription={false}
          />
        </div>
      ) : null}
      {pendingTools.length > 0 ? (
        <>
          <ul className="flex flex-col gap-1">
            {pendingTools.map((tool) => (
              <li
                key={tool.name}
                data-testid="apps-tools-pending"
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <span className="font-medium break-all">{tool.name}</span>
                <span className="badge badge-sm badge-warning">{t("apps.tools.pending")}</span>
                <button
                  type="button"
                  data-tool-control={`approve:${tool.name}`}
                  disabled={busyAny}
                  aria-label={t("apps.tools.approveFor", { tool: tool.name })}
                  onClick={() => onApprove({ tools: [tool.name] }, `approve:${tool.name}`)}
                  className="btn btn-sm pointer-coarse:min-h-11"
                >
                  {t("apps.tools.approve")}
                </button>
              </li>
            ))}
          </ul>
          {pendingTools.length > 1 ? (
            <div>
              <button
                type="button"
                data-tool-control="approve-all:"
                disabled={busyAny}
                onClick={() => onApprove({ all: true }, "approve-all:")}
                className="btn btn-sm pointer-coarse:min-h-11"
              >
                {t("apps.tools.approveAll")}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
