import type { AgentInfo } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { Link, useLocation } from "react-router-dom"
import { api } from "../api/client"
import { useCompletionOrNull } from "../chat/completion"
import { useT } from "../i18n/provider"
import { AgentInstructionsEditor } from "./AgentInstructionsEditor"
import { MemorySettings } from "./MemorySettings"
import { RulesEditor } from "./RulesEditor"
import { useHeadingFocus, useSettleFocus } from "./useSettleFocus"

type LoadStatus = "loading" | "ready" | "error"

function findButton(testid: string, agentID?: string): HTMLElement | null {
  const buttons = document.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)
  if (agentID === undefined) return buttons[0] ?? null
  for (const button of buttons) {
    if (button.dataset.agentId === agentID) return button
  }
  return null
}

/**
 * Agents sub-view (#78): the host-reported agent catalogue (id, name and
 * description where the host reports one — no host reports a per-agent mode
 * or model in the contract), the browser-local default agent for new chats
 * (this browser only; the host default is unchanged), and the
 * Personalization editors this view inherits from the flat settings page
 * (#73): custom instructions and custom rules. Effective permission
 * behaviour is not merged here: the rules list below is the owner's rule
 * surface, pending requests live in Approvals, and per-server tool policies
 * live in Apps — linked, never fabricated into an "effective" view.
 * Focus lifecycle (a11y fix round): default set/clear and Retry park focus
 * on the always-mounted status region and settle displaced-only after the
 * commit (the activating button unmounts on clear-success and while
 * loading; a restored Retry receives focus when the error state returns).
 */
export function AgentsSettings() {
  const t = useT()
  const location = useLocation()
  const completion = useCompletionOrNull()
  // Hash arrival owns focus (rules heading below), so the view h2 must not
  // also grab it while the viewport scrolls to the rules section.
  const headingRef = useHeadingFocus(location.hash === "")
  const [status, setStatus] = useState<LoadStatus>("loading")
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

  // Deep link (#73, relocated by #78): `/settings/agents#custom-rules` — and
  // `/settings#custom-rules`, which the layout redirects here — lands on the
  // rules editor: scroll the section into view AND focus its heading, so
  // keyboard/screen-reader users arrive where the viewport landed (keyed
  // on the hash, so a client-side hash change re-runs it).
  useEffect(() => {
    if (location.hash !== "#custom-rules") return
    const target = document.getElementById("custom-rules")
    target?.scrollIntoView?.({ block: "start" })
    target?.querySelector<HTMLElement>("h4")?.focus({ preventScroll: true })
  }, [location.hash])

  const retry = () => {
    park()
    settle(
      () => findButton("agents-retry") ?? headingRef.current,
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

  return (
    <div className="flex flex-col gap-6" data-testid="settings-agents">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navAgents")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.agentsDescription")}</p>
      </div>

      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        data-testid="agents-status"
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
            {t("settings.agentsLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="agents-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : agents.length === 0 ? (
        <p className="text-sm text-muted">{t("settings.agentsEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {agents.map((agent) => {
            const isBrowserDefault = completion?.agent === agent.id
            return (
              <li
                key={agent.id}
                data-testid="agent-row"
                className="rounded-card border border-subtle bg-surface px-3 py-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{agent.name}</span>
                  <span className="break-all font-mono text-xs text-muted">{agent.id}</span>
                </div>
                {agent.description ? (
                  <p className="mt-1 text-xs text-muted">{agent.description}</p>
                ) : null}
                <div className="mt-2">
                  {isBrowserDefault ? (
                    <span className="text-xs font-medium" aria-current="true">
                      {t("settings.agentsBrowserDefault")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      data-testid="agent-set-default"
                      data-agent-id={agent.id}
                      aria-label={`${t("settings.agentsUseDefault")} ${agent.name}`}
                      disabled={!completion}
                      onClick={() => setDefault(agent)}
                      className="btn btn-ghost btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
                    >
                      {t("settings.agentsUseDefault")}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {completion?.agent ? (
        <p className="text-sm">
          <button
            type="button"
            data-testid="agent-clear-default"
            aria-label={`${t("settings.agentsClearDefault")}: ${currentAgentName ?? ""}`}
            onClick={clearDefault}
            className="btn btn-ghost btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("settings.agentsClearDefault")}
          </button>
        </p>
      ) : null}

      <p className="text-xs text-muted">{t("settings.agentsBrowserDefaultHint")}</p>

      <p className="text-sm text-muted">
        <Link
          to="/approvals"
          className="inline-flex min-h-11 items-center underline-offset-2 hover:underline lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.agentsApprovalsLink")}
        </Link>
      </p>

      {/* Personalization (#73) permanent seat since #78; editors use h4. */}
      <section aria-label={t("settings.personalization")}>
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
