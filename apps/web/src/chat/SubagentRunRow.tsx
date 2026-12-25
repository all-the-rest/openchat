import { useId, useState } from "react"
import { Link } from "react-router-dom"
import { ChevronDownIcon } from "../components/icons"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { formatWhen } from "../tasks/format"
import {
  subagentRunDuration,
  subagentRunTitle,
  subagentStatusKey,
  type SubagentRun,
} from "./subagent-runs"

/**
 * One delegated background run in the parent transcript (#93): a single
 * collapsible row with its status word in the accessible name and a frozen
 * terminal duration. Expansion shows only honest fields (times, where the
 * result lives, the child-thread link); no fake result/timeline sections. The
 * `badge badge-sm` status pill visual is painted by the
 * `openchat-subagent-status-badge` Rune island in an `aria-hidden` absolute
 * layer over the visible localized status text; i18n and the accessible name
 * stay in React.
 */
export function SubagentRunRow({ run, now }: { run: SubagentRun; now?: number }) {
  const t = useT()
  const { locale } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const detailID = useId()
  const title = subagentRunTitle(run, t("chat.subagents.genericTitle"))
  const status = t(subagentStatusKey(run.job.status))
  const duration = subagentRunDuration(run.job, now ?? Date.now(), locale)
  const started = formatWhen(run.job.started, locale)
  const finished =
    run.job.status === "running" ? undefined : formatWhen(run.job.finished, locale)

  return (
    <li
      data-testid="subagent-run"
      data-job-id={run.job.id}
      data-status={run.job.status}
      className="rounded-card border border-subtle bg-surface p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="subagent-run-toggle"
          aria-expanded={expanded}
          aria-controls={detailID}
          aria-label={t("chat.subagents.toggle", { title, status })}
          onClick={() => setExpanded((value) => !value)}
          className="btn btn-ghost btn-xs min-w-0 max-w-full gap-1 pointer-coarse:min-h-11"
        >
          <ChevronDownIcon
            className={`size-3.5 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
          />
          <span className="min-w-0 break-words text-left text-sm font-medium normal-case">
            {title}
          </span>
        </button>
        <span data-testid="subagent-run-status" className="badge badge-sm relative">
          {status}
          <span aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-subagent-status-badge"
              props={{ statusText: status, seat: 20 }}
              className="h-full w-full"
            />
          </span>
        </span>
        {duration ? (
          <span data-testid="subagent-run-duration" className="text-xs text-muted">
            {t("chat.subagents.duration", { duration })}
          </span>
        ) : null}
      </div>

      {expanded ? (
        <div id={detailID} data-testid="subagent-run-detail" className="mt-2 flex flex-col gap-2">
          <div className="flex flex-wrap gap-x-4 text-xs text-muted">
            {started ? (
              <span>{t("chat.subagents.started", { when: started })}</span>
            ) : null}
            {finished ? (
              <span>{t("chat.subagents.finished", { when: finished })}</span>
            ) : null}
          </div>
          <p className="text-sm text-secondary">{t("chat.subagents.resultInThread")}</p>
          <Link
            to={`/c/${encodeURIComponent(run.childSessionID)}`}
            data-testid="subagent-run-open"
            aria-label={t("chat.subagents.openThreadFor", { title })}
            className="link link-hover self-start text-sm pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            {t("chat.subagents.openThread")}
          </Link>
        </div>
      ) : null}
    </li>
  )
}
