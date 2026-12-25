import type { CSSProperties } from "react"
import type { PermissionRequest } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { standingRuleMessage } from "./standingRule"

const TEXT_COLUMNS = 32 // ~8 pt per glyph at 12 pt in the narrowest (~270 pt) card column

/**
 * Explicit island canvas height in points, computed from the wrapped line count
 * of the resolved localized text (mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/standing_rule_text.rs`, 20..=320) so the opaque canvas
 * covers the whole visible React fallback and every line fits without
 * scrolling: 16 pt per `text-xs-line` + 4 pt slack, capped at 320 pt.
 * The island has no focusable nodes, so no 3 pt Rune focus-ring slack is needed.
 */
export function standingRuleSeat(text: string): number {
  const lines = Math.max(1, Math.ceil([...text].length / TEXT_COLUMNS))
  return Math.min(320, Math.max(20, 16 * lines + 4))
}

/**
 * The standing-rule line for one permission request: the exact rule an
 * always answer saves, or why the host will not derive one. The chat card and
 * the approval queue render this one component so the wording never forks;
 * callers place it with the always choice, never with allow once.
 *
 * The host keeps `standingRuleMessage`, `t(...)`, the `<span>` semantics and
 * its visible text content as the accessible fallback under the opaque canvas;
 * `openchat-standing-rule-text` paints only the resolved localized text.
 */
export function StandingRuleText({
  request,
  id,
  testId,
  fallback = false,
}: {
  request: Pick<PermissionRequest, "tool" | "resources">
  id?: string
  testId: string
  /** Show the generic note when no exact rule or specific caveat is known. */
  fallback?: boolean
}) {
  const t = useT()
  const message = standingRuleMessage(request)
  if (message === null && !fallback) return null
  const text =
    message === null ? t("approvals.standingRuleNote") : t(message.key, message.values)
  const seat = standingRuleSeat(text)
  const seatStyle = { "--standing-rule-seat": `${seat}px` } as CSSProperties
  return (
    <span
      id={id}
      data-testid={testId}
      className="relative block h-[var(--standing-rule-seat)] break-words text-xs text-muted"
      style={seatStyle}
    >
      {text}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <RuneSurface
          island="openchat-standing-rule-text"
          props={{ text, seat }}
          className="h-[var(--standing-rule-seat)] w-full"
        />
      </div>
    </span>
  )
}
