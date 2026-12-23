import type { AgentInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useCompletionOrNull } from "../chat/completion"
import { useT } from "../i18n/provider"
import { useSettleFocus } from "./useSettleFocus"

export type AgentsLoadStatus = "loading" | "ready" | "error"

export interface AgentsSettingsState {
  status: AgentsLoadStatus
  agents: AgentInfo[]
  announcement: string
  statusProps: ReturnType<typeof useSettleFocus>["statusProps"]
  /** The browser-local default agent id, null when none. */
  browserDefault: string | null
  hasCompletion: boolean
  currentAgentName: string | null
  retry: (fallback?: () => HTMLElement | null) => void
  setDefault: (agent: AgentInfo) => void
  clearDefault: () => void
}

function findButton(testid: string, agentID?: string): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
  if (agentID === undefined) return buttons[0] ?? null
  for (const button of buttons) {
    if (button.dataset.agentId === agentID) return button
  }
  return null
}

/**
 * Agents sub-view state (#78), shared by the React view and the Rune parity
 * island: the host-reported agent catalogue and the browser-local default
 * agent for new chats. The DOM focus lifecycle stays here; a Rune island only
 * renders the returned state and asks for these actions.
 */
export function useAgentsSettings(): AgentsSettingsState {
  const t = useT()
  const completion = useCompletionOrNull()
  const [status, setStatus] = useState<AgentsLoadStatus>("loading")
  const [agents, setAgents] = useState<AgentInfo[]>([])
  const [announcement, setAnnouncement] = useState("")
  const statusMirror = useRef(status)
  statusMirror.current = status
  const agentMirror = useRef<string | null>(completion?.agent ?? null)
  agentMirror.current = completion?.agent ?? null
  const { statusProps, park, settle } = useSettleFocus([status, completion?.agent])

  const load = useCallback(() => {
    setStatus("loading")
    return api.agents().then(
      (value) => {
        setAgents(value)
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const retry = (fallback?: () => HTMLElement | null) => {
    park()
    settle(
      () => findButton("agents-retry") ?? fallback?.() ?? null,
      () => statusMirror.current !== "loading",
    )
    void load()
  }

  const setDefault = (agent: AgentInfo) => {
    if (!completion) return
    park()
    try {
      completion.setAgent(agent.id)
      setAnnouncement(t("settings.agentsDefaultSet", { agent: agent.name }))
      settle(
        () => null,
        () => agentMirror.current === agent.id,
      )
    } catch {
      settle(() => findButton("agent-set-default", agent.id))
    }
  }

  const clearDefault = () => {
    if (!completion?.agent) return
    park()
    try {
      completion.setAgent(null)
      setAnnouncement(t("settings.agentsDefaultCleared"))
      settle(
        () => null,
        () => agentMirror.current === null,
      )
    } catch {
      settle(() => findButton("agent-clear-default"))
    }
  }

  const currentAgentName = completion?.agent
    ? (agents.find((agent) => agent.id === completion.agent)?.name ?? completion.agent)
    : null

  return {
    status,
    agents,
    announcement,
    statusProps,
    browserDefault: completion?.agent ?? null,
    hasCompletion: Boolean(completion),
    currentAgentName,
    retry,
    setDefault,
    clearDefault,
  }
}
