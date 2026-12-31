import { useEffect, useRef, useState } from "react"
import { useT } from "../i18n/provider"
import { useStreamActive } from "../pwa/stream-guard"
import { requestReload, subscribeWaiting } from "../pwa/register"

const STREAM_HINT_ID = "update-streaming-hint"

export interface UpdateNoticeProps {
  /** Injectable so the update flow can be tested without a real worker. */
  subscribe?: (listener: (worker: ServiceWorker | null) => void) => () => void
  reload?: (worker: ServiceWorker, onSettled: () => void) => void | (() => void)
}

const reloadNotice = (worker: ServiceWorker, onSettled: () => void) =>
  requestReload(worker, undefined, onSettled)

/**
 * A new deployment waits for permission. The notice appears only when a worker
 * is actually waiting, and the reload is an explicit button press. While an
 * answer is streaming the button is disabled, so activating the new shell can
 * never cut a response short.
 */
export function UpdateNotice({
  subscribe = subscribeWaiting,
  reload = reloadNotice,
}: UpdateNoticeProps) {
  const t = useT()
  const streaming = useStreamActive()
  const [worker, setWorker] = useState<ServiceWorker | null>(null)
  const [dismissed, setDismissed] = useState<ServiceWorker | null>(null)
  const [pending, setPending] = useState<ServiceWorker | null>(null)
  const cancelUpdate = useRef<{ worker: ServiceWorker; cancel: () => void } | undefined>(undefined)

  useEffect(() => subscribe(setWorker), [subscribe])
  useEffect(() => () => cancelUpdate.current?.cancel(), [])

  // The selected worker may already control the page while an intervening
  // answer keeps the requested reload pending. Later must remain available.
  const offer = pending ?? worker
  if (!offer || dismissed === offer) return null

  const activate = () => {
    if (pending || cancelUpdate.current) return
    let settled = false
    const cancel = reload(offer, () => {
      settled = true
      if (cancelUpdate.current?.worker === offer) cancelUpdate.current = undefined
      setPending(current => current === offer ? null : current)
    })
    if (cancel && !settled) {
      cancelUpdate.current = { worker: offer, cancel }
      setPending(offer)
    }
  }

  const dismiss = () => {
    cancelUpdate.current?.cancel()
    cancelUpdate.current = undefined
    setPending(null)
    setDismissed(offer)
  }

  return (
    <div
      role="status"
      data-testid="update-notice"
      className="flex shrink-0 flex-wrap items-center gap-2 border-b border-accent/40 bg-accent/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("update.title")}</p>
        <p className="text-xs opacity-90">{t("update.hint")}</p>
        {streaming ? (
          <p id={STREAM_HINT_ID} className="text-xs opacity-90">
            {t("update.streamingHint")}
          </p>
        ) : null}
      </div>
      <button
        type="button"
        data-testid="update-reload"
        onClick={activate}
        disabled={streaming || !!pending}
        aria-describedby={streaming ? STREAM_HINT_ID : undefined}
        className="btn btn-primary btn-xs shrink-0 pointer-coarse:min-h-11"
      >
        {t("update.reload")}
      </button>
      <button
        type="button"
        data-testid="update-dismiss"
        onClick={dismiss}
        className="btn btn-ghost btn-xs shrink-0 pointer-coarse:min-h-11"
      >
        {t("update.dismiss")}
      </button>
    </div>
  )
}
