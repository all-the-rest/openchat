import { useId, type CSSProperties } from "react"
import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { selectSubagentRuns } from "./subagent-runs"
import { SubagentRunRow } from "./SubagentRunRow"

interface SubagentRunListProps {
  jobs: readonly BackgroundJob[]
  sessions: readonly SessionInfo[]
  sessionID: string
  /** Fixed clock for deterministic duration tests; defaults to Date.now(). */
  now?: number
}

const HEADING_LINE = 17 // --text-xs--line-height: 1.0625rem
const HEADING_COLUMNS = 22 // 288pt / 22 = 13.09pt/col ≥ one full-width 13px em
export const SUBAGENT_RUN_LIST_HEADING_COPY_MIN_SEAT = 17
export const SUBAGENT_RUN_LIST_HEADING_COPY_MAX_SEAT = 120

/** Exact canvas height mirrored by `host_seat` in `subagent_run_list_heading_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function subagentRunListHeadingCopySeat(headingText: string): number | null {
  const lines = Math.max(1, Math.ceil([...headingText].length / HEADING_COLUMNS))
  const required = HEADING_LINE * lines
  return required > SUBAGENT_RUN_LIST_HEADING_COPY_MAX_SEAT ? null : Math.max(SUBAGENT_RUN_LIST_HEADING_COPY_MIN_SEAT, required)
}

/**
 * Subagent rows inside the parent transcript (#93). Selection requires the
 * child chat to name the current chat as its parent; no row is guessed.
 * The uppercased `h3` is also painted by one
 * `openchat-subagent-run-list-heading-copy` Rune island; the section,
 * `useId()` label, row selection and dynamic rows stay entirely in React.
 */
export function SubagentRunList({ jobs, sessions, sessionID, now }: SubagentRunListProps) {
  const t = useT()
  const headingID = useId()
  const runs = selectSubagentRuns(jobs, sessionID, sessions)
  if (runs.length === 0) return null

  // Host-side uppercase mirrors the CSS `uppercase` transform on h3 so the
  // island receives the exact displayed heading string (ShortcutsHelp precedent).
  const headingText = t("chat.subagents.sectionLabel").toUpperCase()
  const seat = subagentRunListHeadingCopySeat(headingText)
  const headingStyle = {
    "--subagent-run-list-heading-copy-seat": `${seat ?? 0}px`,
  } as CSSProperties

  return (
    <section data-testid="subagent-runs" aria-labelledby={headingID} className="flex flex-col gap-2">
      <div
        className={seat === null ? "" : "relative min-h-[var(--subagent-run-list-heading-copy-seat)]"}
        style={headingStyle}
      >
        <h3
          id={headingID}
          className="text-xs font-semibold whitespace-nowrap text-muted uppercase break-words"
        >
          {t("chat.subagents.sectionLabel")}
        </h3>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--subagent-run-list-heading-copy-seat)]"
          >
            <RuneSurface
              island="openchat-subagent-run-list-heading-copy"
              props={{ headingText, seat }}
              className="h-[var(--subagent-run-list-heading-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {runs.map((run) => (
          <SubagentRunRow key={run.job.id} run={run} now={now} />
        ))}
      </ul>
    </section>
  )
}
