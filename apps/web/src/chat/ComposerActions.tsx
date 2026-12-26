import type { RefObject } from "react"
import { HOST_BANNER_ID } from "../components/HostStatusBanner"
import { OFFLINE_BANNER_ID } from "../components/OfflineBanner"
import { ChromeIcon } from "../components/controls"
import { SendIcon } from "../components/icons"
import type { DictationController } from "../dictation/useDictation"
import { DictationButton } from "../dictation/DictationButton"
import { useT } from "../i18n/provider"
import { ComposerAddMenu } from "./AddMenu"

export interface ComposerActionsProps {
  sessionID?: string
  addFiles: (files: readonly File[]) => void
  coarsePointer: boolean
  dictation: DictationController
  running: boolean
  /** The draft has content (or the surface allows an empty send). */
  canSubmit: boolean
  sendButtonRef: RefObject<HTMLButtonElement | null>
  submit: () => Promise<void>
  disabled: boolean
  offline: boolean
  hostUnreachable: boolean
  uploading: boolean
  sending: boolean
  onStop: () => void
}

/**
 * The composer's trailing controls. During a run Stop is the one primary
 * action (#212); queueing a turn stays a secondary ghost send and only shows
 * when there is something to queue.
 */
export function ComposerActions({
  sessionID,
  addFiles,
  coarsePointer,
  dictation,
  running,
  canSubmit,
  sendButtonRef,
  submit,
  disabled,
  offline,
  hostUnreachable,
  uploading,
  sending,
  onStop,
}: ComposerActionsProps) {
  const t = useT()

  return (
    <div
      data-testid="composer-actions"
      className={`flex w-full items-center justify-end gap-1 sm:w-auto ${
        // Phones need full 44px targets; the child selector also covers the
        // attachment and dictation buttons that own their own classes.
        coarsePointer ? "min-h-11 [&>button]:min-h-11 [&>button]:min-w-11" : ""
      }`}
    >
      {sessionID ? <ComposerAddMenu onPick={addFiles} coarse={coarsePointer} /> : null}
      {dictation.enabled ? <DictationButton dictation={dictation} /> : null}
      {running && !canSubmit ? null : (
        <button
          ref={sendButtonRef}
          type="button"
          data-testid="send"
          onClick={() => void submit()}
          disabled={disabled || offline || hostUnreachable || uploading || sending || !canSubmit}
          aria-describedby={
            offline
              ? `${OFFLINE_BANNER_ID} offline-composer-hint`
              : hostUnreachable
                ? HOST_BANNER_ID
                : undefined
          }
          aria-label={t("composer.send")}
          title={
            offline
              ? t("offline.title")
              : hostUnreachable
                ? t("host.unreachable")
                : t("composer.send")
          }
          className={`btn ${running ? "btn-ghost" : "btn-primary"} btn-circle ${coarsePointer ? "min-h-11 min-w-11" : ""}`}
        >
          {sending ? (
            <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          ) : running ? (
            // A ghost send keeps its SVG: the island's opaque `accent` ground
            // cannot express the secondary ghost state under the strict
            // `{icon, seat}` contract, and Stop is the run's only primary action.
            <SendIcon className="size-5" />
          ) : (
            <ChromeIcon icon="send" />
          )}
        </button>
      )}
      {running ? (
        <button
          type="button"
          data-testid="stop"
          onClick={onStop}
          aria-label={t("composer.stop")}
          title={t("composer.stop")}
          className={`btn btn-primary btn-circle ${coarsePointer ? "min-h-11 min-w-11" : ""}`}
        >
          <ChromeIcon icon="stop" />
        </button>
      ) : null}
    </div>
  )
}
