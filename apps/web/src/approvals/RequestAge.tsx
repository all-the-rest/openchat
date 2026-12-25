import type { CSSProperties } from "react"
import type { PendingPermissionRequest } from "@openchat/contracts"
import type { Locale, MessageKey, MessageVars } from "../i18n"
import { relativeTime } from "../lib/format"
import { RuneSurface } from "../rune/RuneSurface"

type Translate = (key: MessageKey, vars?: MessageVars) => string

const TEXT_COLUMNS = 30 // ~8.7 pt per glyph at 12 pt in the narrowest (~262 pt) queue-card column

/**
 * Explicit island canvas height in points, computed from the wrapped line count
 * of the joined localized text (mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/request_age.rs`, 20..=320) so the opaque canvas covers the
 * whole visible `<p>` fallback and every line fits without scrolling:
 * 16 pt per `text-xs-line` + 4 pt slack. The island has no focusable nodes, so
 * no 3 pt Rune focus-ring slack is needed.
 */
export function requestAgeSeat(text: string): number {
  const lines = Math.max(1, Math.ceil([...text].length / TEXT_COLUMNS))
  return Math.min(320, Math.max(20, 16 * lines + 4))
}

/**
 * Plain-text age/expiry for one request (#110). Shown only where the host
 * reported a timestamp; nothing is inferred, defaulted or invented. Kept in
 * its own component so the queue page stays within the file-length ceiling.
 *
 * The host keeps `relativeTime` / `Intl` formatting, `t(...)` resolution, the
 * `<p data-testid="approval-request-age">` semantics and its visible text as
 * the accessible fallback under the opaque canvas; `openchat-request-age`
 * paints only the joined resolved string.
 */
export function RequestAge({
  request,
  locale,
  t,
}: {
  request: PendingPermissionRequest
  locale: Locale
  t: Translate
}) {
  const parts: string[] = []
  if (typeof request.createdAt === "number") {
    parts.push(t("approvals.requestAge", { age: relativeTime(request.createdAt, locale) }))
  }
  if (typeof request.expiresAt === "number") {
    parts.push(
      request.expiresAt <= Date.now()
        ? t("approvals.requestExpired")
        : t("approvals.requestExpires", { left: relativeTime(request.expiresAt, locale) }),
    )
  }
  if (parts.length === 0) return null
  const text = parts.join(" · ")
  const seat = requestAgeSeat(text)
  const seatStyle = { "--request-age-seat": `${seat}px` } as CSSProperties
  return (
    <div
      className="relative mt-1 h-[var(--request-age-seat)] text-xs text-muted"
      style={seatStyle}
    >
      <p className="h-[var(--request-age-seat)]" data-testid="approval-request-age">
        {text}
      </p>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <RuneSurface
          island="openchat-request-age"
          props={{ text, seat }}
          className="h-[var(--request-age-seat)] w-full"
        />
      </div>
    </div>
  )
}
