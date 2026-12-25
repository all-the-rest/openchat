import { useEffect, useState, type CSSProperties } from "react"
import { useEventStreamOrNull } from "../api/events"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useSurface } from "../surface/SurfaceProvider"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { AlertIcon } from "./icons"

/** Id the composer's send control points at while the host is down. */
export const HOST_BANNER_ID = "host-unreachable-banner"

/**
 * Exact island canvas heights in points: 56 pt fine pointer (20 pt title +
 * 16 pt hint + 16 pt vertical padding + 4 pt slack) and 64 pt coarse pointer
 * (44 pt Retry button + 16 pt vertical padding + 4 pt slack). The island has no
 * focusable nodes, so no 3 pt Rune focus-ring slack is needed; Retry is a React
 * button outside the canvas seat.
 */
export function bannerNoticeSeat(coarse: boolean): number {
  return coarse ? 64 : 56
}

/**
 * Shell-wide state for a dead OpenCode host. The app answering at all proves
 * it is up, so this banner states the split and offers the only useful action:
 * read `/api/info` once more. A dropped event stream is the outage signal; a
 * reopened stream asks again, so the banner clears on reconnect without a
 * reload. It never polls, takes focus, or dismisses itself: the condition, not
 * the notice, decides when it is gone.
 *
 * The React lines are the accessible `role="status"` content and the visible
 * fallback; `openchat-banner-notice` paints an opaque, a11y-hidden mirror over
 * the icon and text only, leaving the Retry button in React.
 */
export function HostStatusBanner() {
  const t = useT()
  const { hostReachable, refresh } = useSurface()
  const connection = useEventStreamOrNull()?.connection
  const [retrying, setRetrying] = useState(false)
  const seat = bannerNoticeSeat(useMediaQuery("(pointer: coarse)"))

  // The stream is the cheapest proof that the host path changed: it closes
  // when the upstream goes away and reopens when it is back. Ask then, not on a
  // timer; the guards keep one transition to one read.
  useEffect(() => {
    if (connection === "closed" && hostReachable !== false) void refresh()
    if (connection === "open" && hostReachable === false) void refresh()
  }, [connection, hostReachable, refresh])

  if (hostReachable !== false) return null

  const retry = async () => {
    setRetrying(true)
    try {
      await refresh()
    } finally {
      setRetrying(false)
    }
  }

  const titleText = t("host.unreachable")
  const hintText = t("host.unreachableHint")
  const seatStyle = { "--banner-notice-seat": `${seat}px` } as CSSProperties

  return (
    <div
      id={HOST_BANNER_ID}
      role="status"
      aria-live="polite"
      data-testid="host-unreachable"
      className="flex shrink-0 items-center gap-3 border-b border-warning/40 bg-warning/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm text-warning"
    >
      <div className="relative flex min-w-0 flex-1 items-center gap-3">
        <AlertIcon className="size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{titleText}</p>
          <p className="text-xs text-warning/90">{hintText}</p>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-y-2 inset-x-0 flex items-center"
          style={seatStyle}
        >
          <RuneSurface
            island="openchat-banner-notice"
            props={{ titleText, hintText, tone: "warning", seat }}
            className="h-[var(--banner-notice-seat)] w-full"
          />
        </div>
      </div>
      <button
        type="button"
        onClick={() => void retry()}
        disabled={retrying}
        className="btn btn-ghost btn-xs shrink-0 text-warning pointer-coarse:min-h-11"
      >
        {t("host.retry")}
      </button>
    </div>
  )
}
