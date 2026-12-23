import type { ModelInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useCompletionOrNull } from "../chat/completion"
import { useT } from "../i18n/provider"
import { useSettleFocus } from "./useSettleFocus"

export type ModelsLoadStatus = "loading" | "ready" | "error"

export interface ProviderGroup {
  providerID: string
  providerName: string
  entries: ModelInfo[]
}

export interface ModelsSettingsState {
  status: ModelsLoadStatus
  models: ModelInfo[]
  hostDefault: ModelInfo | null | "error" | undefined
  announcement: string
  providers: ProviderGroup[]
  currentModel: ModelInfo | undefined
  currentModelContext: string
  browserDefault: string | null
  statusProps: ReturnType<typeof useSettleFocus>["statusProps"]
  hasCompletion: boolean
  retry: (fallback?: () => HTMLElement | null) => void
  setDefault: (model: ModelInfo) => void
  clearDefault: () => void
}

function findByTestIdAndModel(testid: string, modelID: string): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
  for (const button of buttons) {
    if (button.dataset.modelId === modelID) return button
  }
  return null
}

/**
 * Models sub-view state (#78), shared by the React view and the Rune parity
 * island: the host catalogue, the host-wide default (read-only) and the
 * browser-local completion choice. Focus lifecycle stays here because it is
 * DOM-based and only the React view consumes it.
 */
export function useModelsSettings(): ModelsSettingsState {
  const t = useT()
  const completion = useCompletionOrNull()
  const [status, setStatus] = useState<ModelsLoadStatus>("loading")
  const [models, setModels] = useState<ModelInfo[]>([])
  const [hostDefault, setHostDefault] = useState<ModelInfo | null | "error" | undefined>(undefined)
  const [announcement, setAnnouncement] = useState("")
  const statusMirror = useRef(status)
  statusMirror.current = status
  const modelMirror = useRef<string | null>(completion?.model ?? null)
  modelMirror.current = completion?.model ?? null
  const { statusProps, park, settle } = useSettleFocus([status, completion?.model])

  const load = useCallback(() => {
    setStatus("loading")
    return api.models().then(
      (value) => {
        setModels(value)
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let active = true
    void api.hostDefaultModel().then(
      (value) => {
        if (active) setHostDefault(value.model)
      },
      () => {
        if (active) setHostDefault("error")
      },
    )
    return () => {
      active = false
    }
  }, [])

  const retry = (fallback?: () => HTMLElement | null) => {
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="models-retry"]') ??
        fallback?.() ??
        null,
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

  const providers: ProviderGroup[] = []
  for (const model of models) {
    const group = providers.find((entry) => entry.providerID === model.providerID)
    if (group) group.entries.push(model)
    else
      providers.push({
        providerID: model.providerID,
        providerName: model.providerName,
        entries: [model],
      })
  }

  const currentModel = completion?.model
    ? models.find((entry) => entry.id === completion.model)
    : undefined
  const currentModelContext = currentModel
    ? `${currentModel.providerName} ${currentModel.name} (${currentModel.id})`
    : (completion?.model ?? "")

  return {
    status,
    models,
    hostDefault,
    announcement,
    providers,
    currentModel,
    currentModelContext,
    browserDefault: completion?.model ?? null,
    statusProps,
    hasCompletion: Boolean(completion),
    retry,
    setDefault,
    clearDefault,
  }
}
