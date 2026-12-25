import type { CSSProperties } from "react"
import { useEffect, useState } from "react"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useStreamActive } from "../pwa/stream-guard"
import { requestReload, subscribeWaiting } from "../pwa/register"
import { RuneSurface } from "../rune/RuneSurface"

const STREAM_HINT_ID = "update-streaming-hint"

/**
 * Exact island canvas height in points for the visual text block, mirrored by
 * `update_notice.rs`:
 * - 48 pt fine pointer, two lines (20 pt title + 16 pt hint + 2 pt gap +
 *   4 pt canvas py + 2 pt border + 4 pt slack);
 * - 56 pt coarse pointer, two lines (48 pt + 8 pt slack to align the 44 pt buttons);
 * - 76 pt while streaming, three lines (20 + 16 + 16 pt lines + 4 pt gaps +
 *   4 pt canvas py + 2 pt border + 14 pt slack for wrapped German copy).
 */
export function updateNoticeSeat(coarse: boolean, streaming: boolean): number {
  if (streaming) return 76
  return coarse ? 56 : 48
}

export interface UpdateNoticeProps {
  /** Injectable so the update flow can be tested without a real worker. */
  subscribe?: (listener: (worker: ServiceWorker | null) => void) => () => void
  reload?: (worker: ServiceWorker) => void
}

/**
 * A new deployment waits for permission. The notice appears only when a worker
 * is actually waiting, and the reload is an explicit button press. While an
 * answer is streaming the button is disabled, so activating the new shell can
 * never cut a response short.
 *
 * The host keeps `role="status"`, `aria-describedby`, safe-area padding, both
 * buttons, all i18n and an `sr-only` mirror of the localized lines; the
 * `openchat-update-notice` Rune island paints only the visual text block over
 * an opaque, a11y-hidden canvas once the wasm runtime is ready.
 */
export function UpdateNotice({
  subscribe = subscribeWaiting,
  reload = requestReload,
}: UpdateNoticeProps) {
  const t = useT()
  const streaming = useStreamActive()
  const coarse = useMediaQuery("(pointer: coarse)")
  const [worker, setWorker] = useState<ServiceWorker | null>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => subscribe(setWorker), [subscribe])
  useEffect(() => {
    if (worker) setDismissed(false)
  }, [worker])

  if (!worker || dismissed) return null

  const titleText = t("update.title")
  const hintText = t("update.hint")
  const streamingHintText = streaming ? t("update.streamingHint") : null
  const seat = updateNoticeSeat(coarse, streaming)
  const seatStyle = { "--update-notice-seat": `${seat}px` } as CSSProperties

  return (
    <div
      role="status"
      data-testid="update-notice"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-accent/40 bg-accent/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm"
    >
      <div className="relative min-w-0 flex-1">
        <span className="sr-only">
          <span className="font-medium">{titleText}</span>{" "}
          <span className="text-xs opacity-90">{hintText}</span>
          {streaming ? (
            <>
              {" "}
              <span id={STREAM_HINT_ID} className="text-xs opacity-90">
                {streamingHintText}
              </span>
            </>
          ) : null}
        </span>
        <div
          aria-hidden="true"
          className="pointer-events-none h-[var(--update-notice-seat)] w-full"
          style={seatStyle}
        >
          <RuneSurface
            island="openchat-update-notice"
            props={{ titleText, hintText, streamingHintText, seat }}
            className="h-[var(--update-notice-seat)] w-full"
          />
        </div>
      </div>
      <button
        type="button"
        data-testid="update-reload"
        onClick={() => reload(worker)}
        disabled={streaming}
        aria-describedby={streaming ? STREAM_HINT_ID : undefined}
        className="btn btn-primary btn-xs shrink-0 pointer-coarse:min-h-11"
      >
        {t("update.reload")}
      </button>
      <button
        type="button"
        data-testid="update-dismiss"
        onClick={() => setDismissed(true)}
        className="btn btn-ghost btn-xs shrink-0 pointer-coarse:min-h-11"
      >
        {t("update.dismiss")}
      </button>
    </div>
  )
}
