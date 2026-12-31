import { useId } from "react"
import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { selectSubagentRuns } from "./subagent-runs"
import { SubagentRunRow } from "./SubagentRunRow"

interface SubagentRunListProps {
  jobs: readonly BackgroundJob[]
  sessions: readonly SessionInfo[]
  sessionID: string
  /** Fixed clock for deterministic duration tests; defaults to Date.now(). */
  now?: number
}

/**
 * Subagent rows inside the parent transcript (#93). Selection requires the
 * child chat to name the current chat as its parent; no row is guessed.
 */
export function SubagentRunList({ jobs, sessions, sessionID, now }: SubagentRunListProps) {
  const t = useT()
  const headingID = useId()
  const runs = selectSubagentRuns(jobs, sessionID, sessions)
  if (runs.length === 0) return null

  return (
    <section data-testid="subagent-runs" aria-labelledby={headingID} className="flex flex-col gap-2">
      <h3
        id={headingID}
        className="text-xs font-semibold whitespace-nowrap text-muted uppercase"
      >
        {t("chat.subagents.sectionLabel")}
      </h3>
      <ul className="flex flex-col gap-2">
        {runs.map((run) => (
          <SubagentRunRow key={run.job.id} run={run} now={now} />
        ))}
      </ul>
    </section>
  )
}
