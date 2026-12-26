import type { CSSProperties } from "react"
import type { CompactionNotice } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"

const STATUS_KEY: Record<CompactionNotice["status"], MessageKey> = {
  started: "chat.compactionStarted",
  ended: "chat.compactionEnded",
  failed: "chat.compactionFailed",
}

const REASON_KEY: Record<CompactionNotice["reason"], MessageKey> = {
  auto: "chat.compactionAuto",
  manual: "chat.compactionManual",
}

const SUMMARY_COLUMNS = 36 // ~7 pt per glyph at 12 pt in the narrowest transcript column

/**
 * Explicit island canvas height in points for one summary line, from its
 * wrapped line count (cap 96 pt, mirrored by `compaction_notice.rs`):
 * 16 pt per line + 6 pt padding/border, floored at 24 pt fine / 44 pt coarse
 * pointer. Long localized lines (de) wrap to a second line instead of
 * ellipsizing.
 *
 * The `<summary>` line is painted by the Rune island `openchat-compaction-notice`
 * (#165, #261) (`--compaction-notice-seat`). React keeps the localized summary
 * text in an `sr-only` span for screen readers and existing text selectors,
 * plus all disclosure semantics, the summary/error paragraphs and the Retry button.
 */
export function compactionNoticeSeat(summaryLine: string, coarse: boolean): number {
  const lines = Math.max(
    1,
    Math.min(2, Math.ceil([...summaryLine].length / SUMMARY_COLUMNS)),
  )
  return Math.min(96, Math.max(coarse ? 44 : 24, 16 * lines + 6))
}
export function CompactionSections({
  notices,
  onRetry,
  disabled = false,
}: {
  notices: CompactionNotice[]
  onRetry?: (id: string) => void
  /** True while a run streams: the host rejects compaction with 409. */
  disabled?: boolean
}) {
  const t = useT()
  const coarse = useMediaQuery("(pointer: coarse)")
  if (notices.length === 0) return null

  return (
    <div data-testid="compaction-notices" className="flex flex-col gap-2">
      {notices.map((notice) => {
        const summaryLine = `${t(STATUS_KEY[notice.status])} · ${t(REASON_KEY[notice.reason])}`
        const seat = compactionNoticeSeat(summaryLine, coarse)
        const seatStyle = { "--compaction-notice-seat": `${seat}px` } as CSSProperties
        return (
          <details
            key={notice.id}
            open={notice.status === "failed"}
            data-testid={`compaction-${notice.status}`}
            className="rounded-row border border-subtle bg-surface px-3 py-1.5 text-xs text-secondary"
          >
            <summary className="cursor-pointer select-none">
              <span className="sr-only">{summaryLine}</span>
              <div aria-hidden="true" className="block w-full" style={seatStyle}>
                <RuneSurface
                  island="openchat-compaction-notice"
                  props={{ summaryLine, status: notice.status, seat }}
                  className="h-[var(--compaction-notice-seat)] w-full"
                />
              </div>
            </summary>
            {notice.summary ? (
              <div className="pt-2">
                <p className="pb-1 font-medium text-muted">{t("chat.compactionSummaryLabel")}</p>
                <p data-testid="compaction-summary" className="whitespace-pre-wrap break-words">
                  {notice.summary}
                </p>
              </div>
            ) : null}
            {notice.error ? (
              <p role="alert" data-testid="compaction-reason" className="pt-2 text-error">
                {notice.error}
              </p>
            ) : null}
            {notice.status === "failed" && onRetry ? (
              <button
                type="button"
                data-testid="compaction-retry"
                disabled={disabled}
                onClick={() => onRetry(notice.id)}
                className="btn btn-ghost btn-xs mt-2 pointer-coarse:min-h-11"
              >
                {t("chat.compactionRetry")}
              </button>
            ) : null}
          </details>
        )
      })}
    </div>
  )
}
