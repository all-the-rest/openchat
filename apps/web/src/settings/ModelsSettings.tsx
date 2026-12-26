import type { CSSProperties } from "react"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useHeadingFocus } from "./useSettleFocus"
import { useModelsSettings } from "./useModelsSettings"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `models_settings_header_copy.rs`: 14 heading columns =
// 20.57 pt/col (≥ one full-width 20 px glyph), 20 description columns =
// 14.40 pt/col (≥ one full-width 14 px glyph).
const HEADING_COLUMNS = 14
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 30 // --text-xl--line-height: 1.875rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const MODELS_SETTINGS_HEADER_COPY_MIN_SEAT = 54
export const MODELS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `models_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function modelsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > MODELS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(MODELS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

// Narrowest 288 pt settings column mirrored in `models_host_default_copy.rs`:
// 16 heading/model columns = 18.00 pt/col (≥ one full-width 14 px glyph, extra
// conservative for arbitrary display labels), 22 hint columns = 13.09 pt/col
// (≥ one full-width 13 px glyph).
const HOST_DEFAULT_COLUMNS = 16
const HOST_DEFAULT_HINT_COLUMNS = 22
const HOST_DEFAULT_LINE = 20 // --text-sm--line-height: 1.25rem
const HOST_DEFAULT_HINT_LINE = 17 // --text-xs--line-height: 1.0625rem
const HOST_DEFAULT_MODEL_MARGIN = 8 // mt-2
const HOST_DEFAULT_HINT_MARGIN = 4 // mt-1
export const MODELS_HOST_DEFAULT_COPY_MIN_SEAT = 69
export const MODELS_HOST_DEFAULT_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `models_host_default_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function modelsHostDefaultCopySeat(headingText: string, modelText: string, hintText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HOST_DEFAULT_LINE * lines(headingText, HOST_DEFAULT_COLUMNS)
    + HOST_DEFAULT_MODEL_MARGIN
    + HOST_DEFAULT_LINE * lines(modelText, HOST_DEFAULT_COLUMNS)
    + HOST_DEFAULT_HINT_MARGIN
    + HOST_DEFAULT_HINT_LINE * lines(hintText, HOST_DEFAULT_HINT_COLUMNS)
  return required > MODELS_HOST_DEFAULT_COPY_MAX_SEAT ? null : Math.max(MODELS_HOST_DEFAULT_COPY_MIN_SEAT, required)
}

// Narrowest 288 pt settings column mirrored in `models_browser_default_hint_copy.rs`:
// 22 conservative code-point columns = 13.09 pt/col ≥ one full-width 13 px
// glyph advance for `text-xs` (do not use the earlier 28-column W12 number).
const BROWSER_DEFAULT_HINT_COLUMNS = 22
const BROWSER_DEFAULT_HINT_LINE = 17 // --text-xs--line-height: 1.0625rem
export const MODELS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT = 17
export const MODELS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `models_browser_default_hint_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function modelsBrowserDefaultHintCopySeat(hintText: string): number | null {
  const required = BROWSER_DEFAULT_HINT_LINE * Math.max(1, Math.ceil([...hintText].length / BROWSER_DEFAULT_HINT_COLUMNS))
  return required > MODELS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT ? null : Math.max(MODELS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT, required)
}

const HEADING = "text-xl font-semibold"

/** The picker shows only `deprecated`; alpha/beta get their own label here. */
const STATUS_KEY = {
  alpha: "settings.modelStatusAlpha",
  beta: "settings.modelStatusBeta",
} as const

/**
 * Models sub-view (#78): the host-reported catalogue grouped by provider.
 * Only contract fields render — context window only when the host reports a
 * positive limit (`0` means unreported), capability badges only when true,
 * no cost (no host reports one), and no credential-shaped field ever.
 * "Default for new chats on this browser" is the browser-local completion
 * choice the composer summary persists (`openchat.completion`); the host-wide
 * default is read-only configuration below, unchanged by this choice.
 * Focus lifecycle (a11y fix round): activating a default button parks focus
 * on the always-mounted status region and settles there after the commit
 * (the button unmounts on success); a failed write settles back to the
 * button. Retry parks the same way and settles to the restored Retry.
 */
export function ModelsSettings() {
  const t = useT()
  const { locale } = useI18n()
  const headingRef = useHeadingFocus()
  const {
    status,
    models,
    hostDefault,
    announcement,
    providers,
    currentModelContext,
    browserDefault,
    statusProps,
    hasCompletion,
    retry,
    setDefault,
    clearDefault,
  } = useModelsSettings()

  const number = (value: number) => value.toLocaleString(locale)
  const headingText = t("settings.navModels")
  const descriptionText = t("settings.modelsDescription")
  const seat = modelsSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--models-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties
  const hostDefaultHeadingText = t("settings.hostDefault")
  const hostDefaultModelText = hostDefault === undefined
    ? t("settings.loading")
    : hostDefault === "error"
      ? t("settings.hostDefaultUnavailable")
      : hostDefault === null
        ? t("settings.hostDefaultUnset")
        : hostDefault.name
  const hostDefaultHintText = t("settings.hostDefaultHint")
  const hostDefaultSeat = modelsHostDefaultCopySeat(
    hostDefaultHeadingText,
    hostDefaultModelText,
    hostDefaultHintText,
  )
  const hostDefaultSeatStyle = {
    "--models-host-default-copy-seat": `${hostDefaultSeat ?? 0}px`,
  } as CSSProperties
  const browserDefaultHintText = t("settings.modelsBrowserDefaultHint")
  const browserDefaultHintSeat = modelsBrowserDefaultHintCopySeat(browserDefaultHintText)
  const browserDefaultHintSeatStyle = {
    "--models-browser-default-hint-copy-seat": `${browserDefaultHintSeat ?? 0}px`,
  } as CSSProperties

  return (
    <div className="flex flex-col gap-6" data-testid="settings-models">
      <div
        className={seat === null ? "" : "relative min-h-[var(--models-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className={`${HEADING} outline-none break-words`}>
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--models-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-models-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--models-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        data-testid="models-status"
        className="min-h-5 text-sm text-muted outline-none"
      >
        {announcement}
      </p>

      {status === "loading" ? (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("settings.loading")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("settings.modelsLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="models-retry"
            onClick={() => retry(() => headingRef.current)}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : models.length === 0 ? (
        <p className="text-sm text-muted">{t("settings.modelsEmpty")}</p>
      ) : (
        <>
          {providers.map((group) => (
            <section key={group.providerID} aria-label={group.providerName}>
              <h3 className="text-sm font-semibold text-secondary">{group.providerName}</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {group.entries.map((model) => {
                  const isBrowserDefault = browserDefault === model.id
                  const statusKey = STATUS_KEY[model.status as keyof typeof STATUS_KEY]
                  return (
                    <li
                      key={model.id}
                      data-testid="model-row"
                      className="rounded-card border border-subtle bg-surface px-3 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{model.name}</span>
                        <span className="break-all font-mono text-xs text-muted">{model.id}</span>
                        {model.status === "deprecated" ? (
                          <span className="badge badge-sm">{t("chat.deprecated")}</span>
                        ) : statusKey ? (
                          <span data-testid="model-status" className="text-xs text-muted">
                            {t(statusKey)}
                          </span>
                        ) : null}
                        {model.default ? (
                          <span className="badge badge-sm badge-outline">
                            {t("settings.modelsHostDefault")}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        {model.contextLimit > 0 ? (
                          <span data-testid="model-context">
                            {t("chat.contextWindow", { tokens: number(model.contextLimit) })}
                          </span>
                        ) : null}
                        {model.capabilities.tools ? <span>{t("chat.capabilityTools")}</span> : null}
                        {model.capabilities.reasoning ? (
                          <span>{t("chat.capabilityReasoning")}</span>
                        ) : null}
                        {model.capabilities.image ? <span>{t("chat.capabilityImage")}</span> : null}
                      </p>
                      <div className="mt-2">
                        {isBrowserDefault ? (
                          <span className="text-xs font-medium" aria-current="true">
                            {t("settings.modelsBrowserDefault")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid="model-set-default"
                            data-model-id={model.id}
                            aria-label={`${t("settings.modelsUseDefault")}: ${model.providerName} ${model.name} (${model.id})`}
                            disabled={!hasCompletion}
                            onClick={() => setDefault(model)}
                            className="btn btn-ghost btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
                          >
                            {t("settings.modelsUseDefault")}
                          </button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}

          {browserDefault ? (
            <p className="text-sm">
              <button
                type="button"
                data-testid="model-clear-default"
                aria-label={`${t("settings.modelsClearDefault")}: ${currentModelContext}`}
                onClick={clearDefault}
                className="btn btn-ghost btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
              >
                {t("settings.modelsClearDefault")}
              </button>
            </p>
          ) : null}

          <div
            className={browserDefaultHintSeat === null ? "" : "relative min-h-[var(--models-browser-default-hint-copy-seat)]"}
            style={browserDefaultHintSeatStyle}
          >
            <p className="text-xs text-muted break-words">{browserDefaultHintText}</p>
            {browserDefaultHintSeat === null ? null : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[var(--models-browser-default-hint-copy-seat)]"
              >
                <RuneSurface
                  island="openchat-models-browser-default-hint-copy"
                  props={{ hintText: browserDefaultHintText, seat: browserDefaultHintSeat }}
                  className="h-[var(--models-browser-default-hint-copy-seat)] w-full"
                />
              </div>
            )}
          </div>
        </>
      )}

      <section
        aria-label={hostDefaultHeadingText}
        data-testid="host-default"
        className={hostDefaultSeat === null ? "" : "relative min-h-[var(--models-host-default-copy-seat)]"}
        style={hostDefaultSeatStyle}
      >
        <h3 className="text-sm font-semibold text-secondary break-words">{hostDefaultHeadingText}</h3>
        <p data-testid="host-default-model" className="mt-2 text-sm break-words">
          {hostDefaultModelText}
        </p>
        <p className="mt-1 text-xs text-muted break-words">{hostDefaultHintText}</p>
        {hostDefaultSeat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--models-host-default-copy-seat)]"
          >
            <RuneSurface
              island="openchat-models-host-default-copy"
              props={{
                headingText: hostDefaultHeadingText,
                modelText: hostDefaultModelText,
                hintText: hostDefaultHintText,
                seat: hostDefaultSeat,
              }}
              className="h-[var(--models-host-default-copy-seat)] w-full"
            />
          </div>
        )}
      </section>
    </div>
  )
}
