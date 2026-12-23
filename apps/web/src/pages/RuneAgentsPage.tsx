import { useEffect } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useT } from "../i18n/provider"
import { AgentInstructionsEditor } from "../settings/AgentInstructionsEditor"
import { MemorySettings } from "../settings/MemorySettings"
import { RulesEditor } from "../settings/RulesEditor"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { useAgentsSettings } from "../settings/useAgentsSettings"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * The Agents sub-view: the catalogue, the browser-local default and the
 * approvals link are the Rune island (#165); the personalization editors
 * (memory, instructions, rules) stay React-owned and keep their seat below
 * the island, exactly as the React view had them.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneAgentsPage() {
  const t = useT()
  const location = useLocation()
  // Hash arrival owns focus (rules heading below), so the view heading must
  // not also grab it while the viewport scrolls to the rules section.
  const headingRef = useHeadingFocus(location.hash === "")
  const navigate = useNavigate()
  const {
    status,
    agents,
    announcement,
    browserDefault,
    hasCompletion,
    currentAgentName,
    retry,
    setDefault,
    clearDefault,
  } = useAgentsSettings()

  // Deep link (#73): `/settings/agents#custom-rules` lands on the rules
  // editor: scroll it into view AND focus its heading.
  useEffect(() => {
    if (location.hash !== "#custom-rules") return
    const target = document.getElementById("custom-rules")
    target?.scrollIntoView?.({ block: "start" })
    target?.querySelector<HTMLElement>("h4")?.focus({ preventScroll: true })
  }, [location.hash])

  return (
    <div data-testid="rune-agents" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("settings.navAgents")}
      </h2>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-agents"
          className="h-[1400px] w-full"
          props={{
            status,
            agents: agents.map((agent) => ({
              id: agent.id,
              name: agent.name,
              description: agent.description ?? "",
            })),
            browserDefault: browserDefault ?? "",
            hasCompletion,
            currentName: currentAgentName ?? "",
            announcement,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; agent?: unknown }
            if (change.action === "retry") retry()
            else if (change.action === "clear-default") clearDefault()
            else if (change.action === "open-approvals") void navigate("/approvals")
            else if (change.action === "set-default" && typeof change.agent === "string") {
              const agent = agents.find((entry) => entry.id === change.agent)
              if (agent) setDefault(agent)
            }
          }}
        />
      </div>
      {/* Personalization (#73) permanent seat since #78; editors use h4. */}
      <section aria-label={t("settings.personalization")} className="mx-auto w-full max-w-[768px] px-4 pb-4">
        <h3 className="text-sm font-semibold text-secondary">{t("settings.personalization")}</h3>
        <MemorySettings />
        <AgentInstructionsEditor />
        <div id="custom-rules" className="mt-6 scroll-mt-4">
          <RulesEditor />
        </div>
      </section>
    </div>
  )
}
