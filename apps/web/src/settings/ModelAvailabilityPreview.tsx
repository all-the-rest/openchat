import { useId, useState } from "react"
import {
  modelAvailabilityPolicySchema,
  modelAvailabilityRuleSchema,
  previewModelAvailability,
  type ModelAvailabilityDecision,
  type ModelAvailabilityRule,
  type ModelInfo,
} from "@openchat/contracts"
import { useT } from "../i18n/provider"

/** A local what-if editor over the visible catalogue, never an authorization
 * decision. No policy persistence, admission changes, or provider calls. */
export function ModelAvailabilityPreview({ models }: { models: ModelInfo[] }) {
  const t = useT()
  const choicesId = useId()
  const [defaultEnabled, setDefaultEnabled] = useState(true)
  const [rules, setRules] = useState<ModelAvailabilityRule[]>([])
  const [nextId, setNextId] = useState(1)
  const [provider, setProvider] = useState("")
  const [match, setMatch] = useState<ModelAvailabilityRule["match"]>("exact")
  const [pattern, setPattern] = useState("")
  const [action, setAction] = useState<ModelAvailabilityRule["action"]>("disable")
  const [failure, setFailure] = useState(false)
  const [preview, setPreview] = useState<{ source: ModelInfo[]; decisions: ModelAvailabilityDecision[] } | null>(null)
  const providers = [...new Map(models.map((model) => [model.providerID, model.providerName])).entries()]
  const invalidate = () => { setPreview(null); setFailure(false) }
  const draft = modelAvailabilityRuleSchema.safeParse({ id: `draft-${nextId}`, providerID: provider || null, match, pattern, action })
  const validProvider = provider === "" || providers.some(([id]) => id === provider)
  const add = () => {
    if (!draft.success || !validProvider || rules.length >= 100) return
    setRules([...rules, draft.data]); setNextId(nextId + 1); setPattern(""); invalidate()
  }
  const evaluate = () => {
    invalidate()
    const policy = modelAvailabilityPolicySchema.safeParse({ defaultEnabled, rules })
    if (!policy.success) { setFailure(true); return }
    const decisions = previewModelAvailability(policy.data, models.map((model) => ({
      providerID: model.providerID, modelID: model.id, configuredAndPermitted: true,
    })))
    if (decisions === null) { setFailure(true); return }
    setPreview({ source: models, decisions })
  }
  const result = preview?.source === models ? preview.decisions : null
  const controls = {
    exact: t("settings.modelRulesExact"), glob: t("settings.modelRulesGlob"), substring: t("settings.modelRulesSubstring"),
    enable: t("settings.modelRulesEnable"), disable: t("settings.modelRulesDisable"),
  }
  return (
    <section aria-label={t("settings.modelRulesTitle")} data-testid="model-rules-preview" className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold text-secondary">{t("settings.modelRulesTitle")}</h3>
      <p className="text-xs text-muted">{t("settings.modelRulesHint")}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="checkbox checkbox-sm" checked={defaultEnabled} onChange={(event) => { setDefaultEnabled(event.target.checked); invalidate() }} />
        {t("settings.modelRulesDefault")}
      </label>
      <div className="flex flex-col gap-2 rounded-card border border-subtle bg-surface p-3">
        <label className="text-sm">{t("settings.modelRulesProvider")}
          <select className="select select-bordered w-full" value={provider} onChange={(event) => setProvider(event.target.value)}>
            <option value="">{t("settings.modelRulesAllProviders")}</option>
            {providers.map(([id, name]) => <option key={id} value={id}>{`${name} (${id})`}</option>)}
          </select>
        </label>
        <label className="text-sm">{t("settings.modelRulesMatch")}
          <select className="select select-bordered w-full" value={match} onChange={(event) => setMatch(event.target.value as ModelAvailabilityRule["match"])}>
            {(["exact", "glob", "substring"] as const).map((kind) => <option key={kind} value={kind}>{controls[kind]}</option>)}
          </select>
        </label>
        <label className="text-sm">{t("settings.modelRulesPattern")}
          <input className="input input-bordered w-full" maxLength={200} list={match === "exact" && provider ? choicesId : undefined} value={pattern} onChange={(event) => setPattern(event.target.value)} />
          {match === "exact" && provider ? <datalist id={choicesId}>
            {models.filter((model) => model.providerID === provider).slice(0, 1000).map((model, index) => <option key={`${model.id}:${index}`} value={model.id} />)}
          </datalist> : null}
        </label>
        <label className="text-sm">{t("settings.modelRulesAction")}
          <select className="select select-bordered w-full" value={action} onChange={(event) => setAction(event.target.value as ModelAvailabilityRule["action"])}>
            <option value="enable">{controls.enable}</option><option value="disable">{controls.disable}</option>
          </select>
        </label>
        <button type="button" className="btn btn-sm" disabled={!draft.success || !validProvider || rules.length >= 100} onClick={add}>{t("settings.modelRulesAdd")}</button>
      </div>
      <ul className="flex flex-col gap-1" aria-label={t("settings.modelRulesTitle")}>
        {rules.map((rule) => <li key={rule.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="break-all">{`${rule.providerID ?? t("settings.modelRulesAllProviders")} · ${controls[rule.match]} · ${rule.pattern} · ${controls[rule.action]}`}</span>
          <button type="button" className="btn btn-ghost btn-sm" aria-label={`${t("settings.modelRulesRemove")}: ${rule.pattern} · ${rule.providerID ?? t("settings.modelRulesAllProviders")} · ${controls[rule.action]}`} onClick={() => { setRules(rules.filter((entry) => entry.id !== rule.id)); invalidate() }}>{t("settings.modelRulesRemove")}</button>
        </li>)}
      </ul>
      <button type="button" className="btn btn-sm" onClick={evaluate}>{t("settings.modelRulesPreview")}</button>
      {failure ? <p role="alert" className="text-sm text-error">{t("settings.modelRulesTooLarge")}</p> : null}
      <p role="status" aria-live="polite" className="text-xs text-muted">{result ? t("settings.modelRulesCount", { count: result.length }) : ""}</p>
      {result ? <ul aria-label={t("settings.modelRulesPreview")} className="max-h-80 overflow-y-auto text-sm">
        {models.map((model, index) => <li key={`${model.providerID}:${model.id}:${index}`} data-testid="model-rule-result" className="flex flex-wrap justify-between gap-2 py-1">
          <span className="break-all">{`${model.providerName} · ${model.id}`}</span>
          <span>{result[index]?.enabled ? t("settings.modelRulesEnabled") : t("settings.modelRulesDisabled")}</span>
        </li>)}
      </ul> : null}
    </section>
  )
}
