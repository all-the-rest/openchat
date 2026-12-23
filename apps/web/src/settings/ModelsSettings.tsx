import { useI18n, useT } from "../i18n/provider"
import { useHeadingFocus } from "./useSettleFocus"
import { useModelsSettings } from "./useModelsSettings"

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

  return (
    <div className="flex flex-col gap-6" data-testid="settings-models">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className={`${HEADING} outline-none`}>
          {t("settings.navModels")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.modelsDescription")}</p>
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

          <p className="text-xs text-muted">{t("settings.modelsBrowserDefaultHint")}</p>
        </>
      )}

      <section aria-label={t("settings.hostDefault")} data-testid="host-default">
        <h3 className="text-sm font-semibold text-secondary">{t("settings.hostDefault")}</h3>
        <p data-testid="host-default-model" className="mt-2 text-sm">
          {hostDefault === undefined
            ? t("settings.loading")
            : hostDefault === "error"
              ? t("settings.hostDefaultUnavailable")
              : hostDefault === null
                ? t("settings.hostDefaultUnset")
                : hostDefault.name}
        </p>
        <p className="mt-1 text-xs text-muted">{t("settings.hostDefaultHint")}</p>
      </section>
    </div>
  )
}
