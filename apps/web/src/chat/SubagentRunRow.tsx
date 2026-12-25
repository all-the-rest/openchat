import type { CSSProperties } from "react"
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

// Narrowest detail column at a 320 px viewport: 320 − 32 pt transcript `px-4`
// − 24 pt `li p-3` = 264 pt. DejaVu-cautious conservative character columns:
// 264 / ~8.8 pt per glyph at 13 px `text-xs` = 30, 264 / ~9.4 pt at 14 px
// `text-sm` = 28 (mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
// `apps/web-rune/src/subagent_run_detail.rs`).
const TIMES_COLUMNS = 30
const BODY_COLUMNS = 28
const TIMES_LINE = 17 // --text-xs--line-height
const BODY_LINE = 20 // --text-sm--line-height
const DETAIL_GAP = 8 // gap-2 between the times row and the result paragraph
const MIN_SEAT = 45 // one times line + gap-2 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the expanded times + result copy,
 * mirrored by `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/subagent_run_detail.rs`. The host's `flex flex-wrap
 * gap-x-4` times row is joined with two spaces (no added UI text) and wraps
 * natively in the island; no scroll viewport.
 */
export function subagentRunDetailSeat(
  startedText: string,
  finishedText: string,
  bodyText: string,
): number {
  const timesText = finishedText ? `${startedText}  ${finishedText}` : startedText
  const timesLines = Math.max(1, Math.ceil([...timesText].length / TIMES_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    MAX_SEAT,
    Math.max(MIN_SEAT, TIMES_LINE * timesLines + DETAIL_GAP + BODY_LINE * bodyLines),
  )
}

/**
 * One delegated background run in the parent transcript (#93): a single
 * collapsible row with its status word in the accessible name and a frozen
 * terminal duration. Expansion shows only honest fields (times, where the
 * result lives, the child-thread link); no fake result/timeline sections. The
 * `badge badge-sm` status pill visual is painted by the
 * `openchat-subagent-status-badge` Rune island in an `aria-hidden` absolute
 * layer over the visible localized status text; i18n and the accessible name
 * stay in React. The expanded times line(s) and result paragraph are mirrored
 * by the `openchat-subagent-run-detail` Rune island in a second `aria-hidden`
 * overlay covering only those two blocks; the toggle, badge, duration and
 * open-thread link stay host DOM.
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
  const startedText = started ? t("chat.subagents.started", { when: started }) : ""
  const finishedText = finished ? t("chat.subagents.finished", { when: finished }) : ""
  const bodyText = t("chat.subagents.resultInThread")
  const seat = subagentRunDetailSeat(startedText, finishedText, bodyText)
  const seatStyle = {
    "--subagent-run-detail-seat": `${seat}px`,
    height: `${seat}px`,
  } as CSSProperties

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
        <div data-testid="subagent-run-status" className="badge badge-sm relative">
          {status}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-subagent-status-badge"
              props={{ statusText: status, seat: 20 }}
              className="h-full w-full"
            />
          </div>
        </div>
        {duration ? (
          <span data-testid="subagent-run-duration" className="text-xs text-muted">
            {t("chat.subagents.duration", { duration })}
          </span>
        ) : null}
      </div>

      {expanded ? (
        <div id={detailID} data-testid="subagent-run-detail" className="mt-2 flex flex-col gap-2">
          <div className="relative flex flex-col gap-2" style={seatStyle}>
            <div className="flex flex-wrap gap-x-4 text-xs text-muted">
              {startedText ? <span>{startedText}</span> : null}
              {finishedText ? <span>{finishedText}</span> : null}
            </div>
            <p className="text-sm text-secondary">{bodyText}</p>
            {startedText ? (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <RuneSurface
                  island="openchat-subagent-run-detail"
                  props={{ startedText, finishedText, bodyText, seat }}
                  className="h-[var(--subagent-run-detail-seat)] w-full"
                />
              </div>
            ) : null}
          </div>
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
