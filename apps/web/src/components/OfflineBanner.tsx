import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { useOffline } from "../pwa/offline"
import { RuneSurface } from "../rune/RuneSurface"
import { AlertIcon } from "./icons"

/** Id the offline composer points at for its explanation. */
export const OFFLINE_BANNER_ID = "offline-banner"

/**
 * Exact island canvas height in points: 20 pt title + 16 pt hint + 16 pt vertical
 * padding + 4 pt slack. The island has no focusable nodes, so no 3 pt Rune
 * focus-ring slack is needed.
 */
export const OFFLINE_BANNER_SEAT = 56

/**
 * Shell-wide offline state. Unlike the host banner, this is about the browser's
 * own connection: it appears when `navigator.onLine` is false or an API fetch
 * failed, and clears on the matching recovery signal. It takes no action and
 * never dismisses itself — the connection decides.
 *
 * The React lines are the accessible `role="status"` content and the visible
 * fallback; `openchat-banner-notice` paints an opaque, a11y-hidden mirror over
 * them once the wasm runtime is ready.
 */
export function OfflineBanner() {
  const t = useT()
  const offline = useOffline()
  if (!offline) return null

  const titleText = t("offline.title")
  const hintText = t("offline.hint")
  const seatStyle = { "--banner-notice-seat": `${OFFLINE_BANNER_SEAT}px` } as CSSProperties

  return (
    <div
      id={OFFLINE_BANNER_ID}
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      className="flex shrink-0 items-center gap-3 border-b border-error/40 bg-error/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm text-error"
    >
      <div className="relative flex min-w-0 flex-1 items-center gap-3">
        <AlertIcon className="size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{titleText}</p>
          <p className="text-xs text-error/90">{hintText}</p>
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-y-2 inset-x-0 flex items-center"
          style={seatStyle}
        >
          <RuneSurface
            island="openchat-banner-notice"
            props={{ titleText, hintText, tone: "danger", seat: OFFLINE_BANNER_SEAT }}
            className="h-[var(--banner-notice-seat)] w-full"
          />
        </div>
      </div>
    </div>
  )
}
