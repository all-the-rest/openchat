import { STT_MODEL_TOTAL_BYTES } from "@openchat/contracts"
import { RuneSurface } from "../rune/RuneSurface"
import { useT } from "../i18n/provider"
import { AlertIcon, CloseIcon } from "../components/icons"
import { ERROR_MESSAGE_KEYS } from "./errors"
import { formatBytes } from "./format"
import type { DictationController } from "./useDictation"

// Narrowest `.modal-box` copy column: 320 px viewport × daisyUI
// `width: 91.6667%` = 293.3 px − 48 pt daisyUI `padding: 1.5rem` = 245 pt
// (`.modal` itself has `padding: 0`). 16 title columns allocate 15.3 pt/col
// (≥ 13.5 pt em at 18 px `text-lg`), 15 body columns 16.3 pt/col (≥ 12 pt em
// at 16 px base) — margin for wide CJK and emoji; ZWJ counts members.
const TITLE_COLUMNS = 16
const BODY_COLUMNS = 15
const TITLE_LINE = 28 // --text-lg--line-height: 1.75rem
const BODY_LINE = 26 // --text-base--line-height: 1.625rem
const BODY_PAD_Y = 32 // `py-4`: 16 pt top + bottom
const MIN_SEAT = 86 // one title line + py-4 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the h3 + p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/dictation_consent_copy.rs` (86..=320). `bodyText` already
 * contains the host-formatted `{size}`, so its code-point count drives line
 * wrapping. Return null instead of clipping when the uncapped height exceeds
 * the canvas limit; the host then keeps the visible DOM copy.
 */
export function dictationConsentCopySeat(titleText: string, bodyText: string): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const required = TITLE_LINE * titleLines + BODY_PAD_Y + BODY_LINE * bodyLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

/** Busy, download, limit and error lines plus the always-visible path label. */
export function DictationFeedback({ dictation }: { dictation: DictationController }) {
  const t = useT()
  const transcribing = dictation.status === "transcribing"
  const error = dictation.status === "error" ? dictation.error : null
  const notice = dictation.notice
  const progress = dictation.progress
  const size = formatBytes(STT_MODEL_TOTAL_BYTES)
  const titleText = t("dictation.download.title")
  const bodyText = t("dictation.download.body", { size })
  const seat = dictationConsentCopySeat(titleText, bodyText)

  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap items-center gap-2 px-2">
        <p data-testid="dictation-path" className="text-xs text-muted">
          {t(dictation.path === "local" ? "dictation.path.local" : "dictation.path.server")}
        </p>
        {dictation.path === "local" ? (
          <button
            type="button"
            data-testid="dictation-delete-model"
            onClick={() => void dictation.forgetModel()}
            className="btn btn-ghost btn-xs min-h-9 text-muted pointer-coarse:min-h-11"
          >
            {t("dictation.model.delete")}
          </button>
        ) : null}
        {dictation.path === "server" && dictation.localAvailable ? (
          <button
            type="button"
            data-testid="dictation-use-local"
            onClick={dictation.chooseLocal}
            className="btn btn-ghost btn-xs min-h-9 text-muted pointer-coarse:min-h-11"
          >
            {t("dictation.model.useLocal")}
          </button>
        ) : null}
      </div>

      {progress ? (
        <div data-testid="dictation-progress" className="px-2 text-xs text-muted">
          <p>
            {t(progress.resumed ? "dictation.model.resuming" : "dictation.model.progress", {
              loaded: formatBytes(progress.loaded),
              total: formatBytes(progress.total || STT_MODEL_TOTAL_BYTES),
            })}
          </p>
          <progress
            className="progress progress-primary w-full"
            value={progress.loaded}
            max={progress.total || STT_MODEL_TOTAL_BYTES}
          />
        </div>
      ) : null}

      {transcribing ? (
        <p role="status" data-testid="dictation-busy" className="px-2 text-xs text-muted">
          {t("dictation.transcribing")}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="dictation-notice" className="px-2 text-xs text-warning">
          {notice.kind === "time"
            ? t("dictation.limit.time", { duration: notice.value })
            : t("dictation.limit.size", { size: notice.value })}
        </p>
      ) : null}
      {error ? (
        <div
          role="alert"
          data-testid="dictation-error"
          className="flex flex-wrap items-center gap-2 rounded-card border border-error/40 bg-error/10 px-3 py-2 text-sm text-error"
        >
          <AlertIcon className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">{t(ERROR_MESSAGE_KEYS[error])}</p>
          <button
            type="button"
            data-testid="dictation-retry"
            onClick={dictation.retry}
            className="btn btn-ghost btn-xs min-h-9 text-error pointer-coarse:min-h-11"
          >
            {t("dictation.retry")}
          </button>
          <button
            type="button"
            onClick={dictation.dismiss}
            aria-label={t("chat.dismiss")}
            title={t("chat.dismiss")}
            className="btn btn-ghost btn-xs min-h-9 min-w-9 text-error pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <CloseIcon className="size-4" />
          </button>
        </div>
      ) : null}

      {dictation.consentPending ? (
        <dialog open data-testid="dictation-consent" aria-label={titleText} className="modal modal-open">
          <div className="modal-box">
            <div
              className={seat === null ? "" : "relative"}
              style={seat === null ? undefined : { height: `${seat}px` }}
            >
              <h3 className="text-lg font-bold break-words">{titleText}</h3>
              <p className="py-4 break-words">{bodyText}</p>
              {seat === null ? null : (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  <RuneSurface
                    island="openchat-dictation-consent-copy"
                    props={{ titleText, bodyText, seat }}
                    className="h-full w-full"
                  />
                </div>
              )}
            </div>
            <div className="modal-action flex-wrap justify-end gap-2">
              <button
                type="button"
                data-testid="dictation-consent-download"
                onClick={dictation.chooseLocal}
                className="btn btn-primary pointer-coarse:min-h-11"
              >
                {t("dictation.download.start")}
              </button>
              {dictation.serverAvailable ? (
                <button
                  type="button"
                  data-testid="dictation-consent-server"
                  onClick={dictation.chooseServer}
                  className="btn pointer-coarse:min-h-11"
                >
                  {t("dictation.download.server")}
                </button>
              ) : null}
              <button
                type="button"
                data-testid="dictation-consent-cancel"
                onClick={dictation.decline}
                className="btn pointer-coarse:min-h-11"
              >
                {t("dictation.download.cancel")}
              </button>
            </div>
          </div>
        </dialog>
      ) : null}
    </div>
  )
}
