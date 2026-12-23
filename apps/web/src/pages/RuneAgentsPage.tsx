import { useNavigate } from "react-router-dom"
import { useAgentsSettings } from "../settings/useAgentsSettings"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Agents sub-view (#165). The catalogue,
 * the browser-local default and the focus lifecycle stay in React
 * (`useAgentsSettings`); the island renders them and reports intents back.
 * The personalization editors stay React-owned, so `/settings/agents` keeps
 * the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneAgentsPage() {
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

  return (
    <div data-testid="rune-agents" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
    </div>
  )
}
