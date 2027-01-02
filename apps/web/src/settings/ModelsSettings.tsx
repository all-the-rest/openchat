import type { ModelInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useAuthOrNull } from "../auth/provider"
import { AdminDefaultModelSettings } from "./AdminDefaultModelSettings"
import { useCompletionOrNull } from "../chat/completion"
import { modelProviderLabel } from "../chat/model-provider-label"
import { useI18n, useT } from "../i18n/provider"
import { useHeadingFocus, useSettleFocus } from "./useSettleFocus"

type LoadStatus = "loading" | "ready" | "error"

const HEADING = "text-xl font-semibold"

/** The picker shows only `deprecated`; alpha/beta get their own label here. */
const STATUS_KEY = {
  alpha: "settings.modelStatusAlpha",
  beta: "settings.modelStatusBeta",
} as const

function findByTestIdAndModel(testid: string, modelID: string): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
  for (const button of buttons) {
    if (button.dataset.modelId === modelID) return button
  }
  return null
}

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
  const completion = useCompletionOrNull()
  const auth = useAuthOrNull()
  const canEditHost = auth?.status === "authenticated" && (auth.role === "admin" || auth.role === "super-admin" || auth.authMode === "basic")
  const headingRef = useHeadingFocus()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [models, setModels] = useState<ModelInfo[]>([])
  const [query, setQuery] = useState("")
  const modelsGeneration = useRef<symbol | null>(null)
  const [hostDefault, setHostDefault] = useState<ModelInfo | null | "error" | undefined>(undefined)
  const [announcement, setAnnouncement] = useState("")
  const statusMirror = useRef(status)
  statusMirror.current = status
  const modelMirror = useRef<string | null>(completion?.model ?? null)
  modelMirror.current = completion?.model ?? null
  const { statusProps, park, settle } = useSettleFocus([status, completion?.model])

  const load = useCallback(() => {
    const generation = Symbol()
    modelsGeneration.current = generation
    setModels([])
    setStatus("loading")
    return api.models().then(
      (value) => {
        if (generation !== modelsGeneration.current) return
        setModels(value)
        setStatus("ready")
      },
      () => { if (generation === modelsGeneration.current) setStatus("error") },
    )
  }, [])

  useEffect(() => {
    void load()
    return () => { modelsGeneration.current = null }
  }, [load])

  const hostGeneration = useRef<symbol | null>(null)
  const loadHostDefault = useCallback(() => {
    const generation = Symbol()
    hostGeneration.current = generation
    void api.hostDefaultModel().then(
      (value) => {
        if (generation === hostGeneration.current) setHostDefault(value.model)
      },
      () => {
        if (generation === hostGeneration.current) setHostDefault("error")
      },
    )
  }, [])

  useEffect(() => {
    loadHostDefault()
    return () => {
      hostGeneration.current = null
    }
  }, [loadHostDefault])

  const retry = () => {
    park()
    settle(
      () => document.querySelector<HTMLElement>('[data-testid="models-retry"]') ?? headingRef.current,
      () => statusMirror.current !== "loading",
    )
    void load()
  }

  const setDefault = (model: ModelInfo) => {
    if (!completion) return
    park()
    try {
      completion.setModel(model.id)
      setAnnouncement(t("settings.modelsDefaultSet", { model: model.name }))
      settle(
        () => null,
        () => modelMirror.current === model.id,
      )
    } catch {
      settle(() => findByTestIdAndModel("model-set-default", model.id))
    }
  }

  const clearDefault = () => {
    if (!completion) return
    park()
    try {
      completion.setModel(null)
      setAnnouncement(t("settings.modelsDefaultCleared"))
      settle(
        () => null,
        () => modelMirror.current === null,
      )
    } catch {
      settle(() => document.querySelector<HTMLElement>('[data-testid="model-clear-default"]'))
    }
  }

  const providers: { providerID: string; providerName: string; entries: ModelInfo[] }[] = []
  const needle = query.trim().toLowerCase()
  for (const model of models) {
    if (needle && ![model.id, model.name, model.providerID, model.providerName].some((field) => field.toLowerCase().includes(needle))) continue
    const group = providers.find((entry) => entry.providerID === model.providerID)
    if (group) group.entries.push(model)
    else providers.push({ providerID: model.providerID, providerName: modelProviderLabel(model, models), entries: [model] })
  }

  const currentModel = completion?.model
    ? models.find((entry) => entry.id === completion.model)
    : undefined
  const currentModelContext = currentModel
    ? `${currentModel.providerName} ${currentModel.name} (${currentModel.id})`
    : (completion?.model ?? "")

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
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : models.length === 0 ? (
        <p className="text-sm text-muted">{t("settings.modelsEmpty")}</p>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {t("chat.modelSearch")}
            <input type="search" className="input input-bordered w-full" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          {providers.length === 0 ? <p role="status" className="text-sm text-muted">{t("chat.noModels")}</p> : null}
          {providers.map((group) => (
            <section key={group.providerID} aria-label={group.providerName}>
              <h3 className="text-sm font-semibold text-secondary">{group.providerName}</h3>
              <ul className="mt-2 flex flex-col gap-2">
                {group.entries.map((model) => {
                  const isBrowserDefault = completion?.model === model.id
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
                        {model.configured === false ? (
                          <span className="badge badge-sm badge-warning">{t("chat.modelNotConfigured")}</span>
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
                            disabled={!completion || model.configured === false}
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

          {completion?.model ? (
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
                : <>
                  {`${modelProviderLabel(hostDefault, models)} · ${hostDefault.name} (${hostDefault.id})`}
                  {hostDefault.configured === false ? <span className="badge badge-sm badge-warning">{t("chat.modelNotConfigured")}</span> : null}
                </>}
        </p>
        {canEditHost ? (
          <AdminDefaultModelSettings models={status === "ready" ? models : []} onSaved={() => {
            if (hostGeneration.current === null) return
            void load()
            void completion?.refreshModels().catch(() => undefined)
            loadHostDefault()
          }} />
        ) : <p className="mt-1 text-xs text-muted">{t("settings.hostDefaultHint")}</p>}
      </section>
    </div>
  )
}
