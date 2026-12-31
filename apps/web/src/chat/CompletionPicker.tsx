import { useT } from "../i18n/provider"
import { effectiveModel, useCompletionOrNull } from "./completion"

const SELECT =
  "select select-sm max-w-[10rem] border border-subtle bg-surface text-xs text-secondary pointer-coarse:min-h-11"

/** The agent half of the same persisted choice; a single agent needs no picker. */
export function AgentSelect({ className = "" }: { className?: string }) {
  const t = useT()
  const completion = useCompletionOrNull()
  if (!completion?.loaded || completion.agents.length <= 1) return null
  const { agent, agents, setAgent } = completion
  return (
    <label className={`flex items-center gap-1 ${className}`.trim()}>
      <span className="sr-only">{t("chat.agentLabel")}</span>
      <select
        data-testid="agent-select"
        aria-label={t("chat.agentLabel")}
        title={t("chat.agentLabel")}
        value={agent ?? ""}
        onChange={(event) => setAgent(event.target.value || null)}
        className={`${SELECT}`}
      >
        <option value="">{t("chat.defaultChoice")}</option>
        {agents.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Reasoning effort as this host exposes it. There is no separate effort
 * field: a reasoning model's variants are its effort choices and ride the
 * existing `variant` prompt parameter. A model without reasoning support or
 * without variants has no effort to choose, so no trigger renders.
 */
export function EffortSelect({ className = "" }: { className?: string }) {
  const t = useT()
  const completion = useCompletionOrNull()
  if (!completion?.loaded) return null
  const { model, variant, models, setModel } = completion
  const active = effectiveModel(models, model)
  if (!active?.capabilities.reasoning || active.variants.length === 0) return null
  // A variant only belongs to an explicitly chosen model that still offers
  // it; the host default starts at its own default.
  const value =
    model === active.id && variant && active.variants.includes(variant) ? variant : ""
  return (
    <label className={`flex items-center gap-1 ${className}`.trim()}>
      <span className="sr-only">{t("chat.effortLabel")}</span>
      <select
        data-testid="effort-select"
        aria-label={t("chat.effortLabel")}
        title={t("chat.effortLabel")}
        value={value}
        onChange={(event) => setModel(active.id, event.target.value || null)}
        className={`${SELECT}`}
      >
        <option value="">{t("chat.defaultChoice")}</option>
        {active.variants.map((entry) => (
          <option key={entry} value={entry}>
            {entry}
          </option>
        ))}
      </select>
    </label>
  )
}
