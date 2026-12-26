import type { CSSProperties } from "react"
import { useEffect, useState } from "react"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useStreamActive } from "../pwa/stream-guard"
import { requestReload, subscribeWaiting } from "../pwa/register"
import { RuneSurface } from "../rune/RuneSurface"

const STREAM_HINT_ID = "update-streaming-hint"

const TITLE_COLUMNS = 34 // ~10 pt per glyph at 14 pt title in the narrowest text column
const HINT_COLUMNS = 48 // ~7 pt per glyph at 12 pt hint in the narrowest text column

/**
 * Explicit island canvas height in points for the visual text block, computed
 * from the wrapped line counts of the real localized strings (mirrored by
 * `update_notice.rs`, cap 160 pt) so en/de copy fits at narrow widths:
 * 20 pt per title line + 16 pt per hint/streaming line + 2 pt gaps + 4 pt
 * canvas py + 2 pt border + 4 pt slack, floored at 48 pt fine pointer /
 * 56 pt coarse pointer (aligns the 44 pt buttons) / 76 pt while streaming.
 * The text block owns its row below `sm` (`basis-full`), so the columns above
 * assume the full-width row rather than the ~110 pt squeezed beside buttons.
 * The island has no focusable nodes, so no 3 pt Rune focus-ring slack is needed.
 */
export function updateNoticeSeat(
  titleText: string,
  hintText: string,
  streamingHintText: string | null,
  coarse: boolean,
): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const hintLines = Math.max(1, Math.ceil([...hintText].length / HINT_COLUMNS))
  let computed = 20 * titleLines + 16 * hintLines + 2 + 4 + 2 + 4
  if (streamingHintText !== null) {
    const streamingLines = Math.max(
      1,
      Math.ceil([...streamingHintText].length / HINT_COLUMNS),
    )
    computed += 16 * streamingLines + 2
  }
  const floor =
    streamingHintText !== null ? 76 : coarse ? 56 : 48
  return Math.min(160, Math.max(floor, computed))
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
  const seat = updateNoticeSeat(titleText, hintText, streamingHintText, coarse)
  const seatStyle = { "--update-notice-seat": `${seat}px` } as CSSProperties

  return (
    <div
      role="status"
      data-testid="update-notice"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-accent/40 bg-accent/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm"
    >
      <div className="relative min-w-0 basis-full sm:basis-auto sm:flex-1">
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
