import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
import { AlertIcon } from "./icons"

const MESSAGE_COLUMNS = 28 // ~9 pt per glyph at 14 pt in the narrowest (~250 pt) text column

/**
 * Explicit island canvas height in points, computed from the wrapped line
 * count of `message` (mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/error_banner.rs`, 32..=300) so the opaque canvas covers
 * the whole visible `<p>` mirror and every line fits without scrolling:
 * 20 pt per `text-sm` line + 16 pt `py-2` + 2 pt border, floored at 40 pt
 * fine (single line) / 48 pt coarse (44 pt touch-target dismiss button).
 * The island has no focusable nodes, so no 3 pt Rune focus-ring slack is needed.
 */
export function errorBannerSeat(message: string, coarse: boolean): number {
  const lines = Math.max(1, Math.ceil([...message].length / MESSAGE_COLUMNS))
  return Math.min(300, Math.max(coarse ? 48 : 40, 20 * lines + 18))
}

/**
 * Inline error alert shared across pages. The React `role="alert"` region,
 * `mb-2` wrapper, visible `<p>{message}</p>` mirror, i18n dismiss button and
 * `onDismiss` stay in the host; `openchat-error-banner` paints the opaque
 * warning triangle, error tint, border and message over the icon and text only,
 * leaving the dismiss button reachable in React.
 */
export function ErrorBanner({
  message,
  onDismiss,
}: {
  message: string
  onDismiss?: () => void
}) {
  const t = useT()
  const seat = errorBannerSeat(message, useMediaQuery("(pointer: coarse)"))
  const seatStyle = { "--error-banner-seat": `${seat}px` } as CSSProperties

  return (
    <div
      role="alert"
      className="mb-2 flex h-[var(--error-banner-seat)] w-full items-center gap-3 rounded-card border border-error/40 bg-error/10 px-3 py-2 text-sm text-error"
      style={seatStyle}
    >
      <div className="relative flex min-w-0 flex-1 items-center gap-3">
        <AlertIcon className="size-4 shrink-0" />
        <p className="flex-1">{message}</p>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-y-2 -inset-x-3 flex items-center"
        >
          <RuneSurface
            island="openchat-error-banner"
            props={{ message, seat }}
            className="h-[var(--error-banner-seat)] w-full"
          />
        </div>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="btn btn-ghost btn-xs text-error pointer-coarse:min-h-11"
        >
          {t("chat.dismiss")}
        </button>
      ) : null}
    </div>
  )
}
