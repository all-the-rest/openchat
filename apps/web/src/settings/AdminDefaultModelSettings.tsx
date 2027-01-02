import type { ModelInfo } from "@openchat/contracts"
import { useEffect, useState } from "react"
import { api } from "../api/client"
import { modelProviderLabel } from "../chat/model-provider-label"
import { useT } from "../i18n/provider"

export function AdminDefaultModelSettings({ models, onSaved }: { models: ModelInfo[]; onSaved(): void }) {
  const t = useT()
  const [current, setCurrent] = useState<string | null | undefined>(undefined)
  const [selected, setSelected] = useState("")
  const [unavailable, setUnavailable] = useState(false)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<"saved" | "error" | null>(null)
  useEffect(() => {
    let active = true
    void api.adminDefaultModel().then(({ modelId }) => {
      if (active) { setCurrent(modelId); setSelected(modelId ?? "") }
    }, () => { if (active) setUnavailable(true) })
    return () => { active = false }
  }, [])
  if (unavailable) return <p role="status" className="text-xs text-muted">{t("settings.hostDefaultAdminUnavailable")}</p>
  const selectedModel = models.find((model) => model.id === selected)
  const selectionVisible = selectedModel && (selected === current || selectedModel.configured !== false)
  const save = async () => {
    if (!selectionVisible || selected === current || saving) return
    setSaving(true)
    setResult(null)
    try {
      const { modelId } = await api.setAdminDefaultModel(selected)
      if (modelId !== selected) throw new Error("Unconfirmed default")
      setCurrent(modelId)
      setResult("saved")
      onSaved()
    } catch { setResult("error") } finally { setSaving(false) }
  }
  return (
    <div className="mt-3 flex flex-col gap-2">
      <label className="text-sm">
        {t("settings.hostDefaultAdminSelect")}
        <select className="select select-bordered w-full" value={selectionVisible ? selected : ""} disabled={current === undefined || models.length === 0 || saving} onChange={(event) => { setSelected(event.target.value); setResult(null) }}>
          <option value="" disabled>{t("settings.hostDefaultUnset")}</option>
          {models.map((model) => <option key={model.id} value={model.id} disabled={model.configured === false}>{`${modelProviderLabel(model, models)} · ${model.name} (${model.id})${model.configured === false ? ` · ${t("chat.modelNotConfigured")}` : ""}`}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted">{t("settings.hostDefaultAdminHint")}</p>
      <button type="button" className="btn btn-primary btn-sm" disabled={current === undefined || !selectionVisible || selected === current || saving} onClick={() => void save()}>{t("settings.hostDefaultAdminSave")}</button>
      <p role="status" aria-live="polite" className="text-sm">{result === "saved" ? t("settings.hostDefaultAdminSaved") : result === "error" ? t("settings.hostDefaultAdminFailed") : ""}</p>
    </div>
  )
}
