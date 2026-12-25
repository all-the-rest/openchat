import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import {
  COMPANION_STATUS_DOT,
  COMPANION_STATUS_KEY,
  COMPANION_STATUS_SEAT,
  type CompanionStatus,
} from "./companion-status"

/**
 * The helper line under a Companion's name: one status dot plus the localised
 * state. An unknown state renders nothing - never a guessed "active".
 *
 * The host keeps `data-testid`, `data-status`, i18n, the visible dot span and
 * the localized text as the accessible fallback under the opaque canvas;
 * `openchat-companion-status-line` paints only the dot + text visual in the
 * 17 pt `text-xs` line-height seat (`--companion-status-seat`).
 */
export function CompanionStatusLine({ status }: { status?: CompanionStatus }) {
  const t = useT()
  if (!status) return null
  const key = COMPANION_STATUS_KEY[status]
  if (!key) return null
  const text = t(key)
  const seatStyle = { "--companion-status-seat": `${COMPANION_STATUS_SEAT}px` } as CSSProperties
  return (
    <span
      data-testid="companion-status"
      data-status={status}
      className="relative flex h-[var(--companion-status-seat)] min-w-0 items-center gap-1 text-xs text-muted"
      style={seatStyle}
    >
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${COMPANION_STATUS_DOT[status]}`}
      />
      <span className="truncate">{text}</span>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <RuneSurface
          island="openchat-companion-status-line"
          props={{ text, status, seat: COMPANION_STATUS_SEAT }}
          className="h-[var(--companion-status-seat)] w-full"
        />
      </div>
    </span>
  )
}
