import { useEffect, type CSSProperties } from "react"
import { Link, useLocation } from "react-router-dom"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { AgentInstructionsEditor } from "./AgentInstructionsEditor"
import { MemorySettings } from "./MemorySettings"
import { RulesEditor } from "./RulesEditor"
import { useHeadingFocus } from "./useSettleFocus"
import { useAgentsSettings } from "./useAgentsSettings"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `agents_browser_default_hint_copy.rs`: 22 conservative
// code-point columns = 13.09 pt/col ≥ one full-width 13 px glyph advance for
// `text-xs` (do not use the earlier 28-column W12 number).
const HINT_COLUMNS = 22
const HINT_LINE = 17 // --text-xs--line-height: 1.0625rem
export const AGENTS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT = 17
export const AGENTS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `agents_browser_default_hint_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function agentsBrowserDefaultHintCopySeat(hintText: string): number | null {
  const required = HINT_LINE * Math.max(1, Math.ceil([...hintText].length / HINT_COLUMNS))
  return required > AGENTS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT ? null : Math.max(AGENTS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT, required)
}

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `agents_settings_header_copy.rs`: 14 heading columns =
// 20.57 pt/col (≥ one full-width 20 px glyph), 20 description columns =
// 14.40 pt/col (≥ one full-width 14 px glyph).
const HEADER_HEADING_COLUMNS = 14
const HEADER_DESCRIPTION_COLUMNS = 20
const HEADER_HEADING_LINE = 30 // --text-xl--line-height: 1.875rem
const HEADER_DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const HEADER_DESCRIPTION_MARGIN = 4 // mt-1
export const AGENTS_SETTINGS_HEADER_COPY_MIN_SEAT = 54
export const AGENTS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `agents_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function agentsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADER_HEADING_LINE * lines(headingText, HEADER_HEADING_COLUMNS) + HEADER_DESCRIPTION_MARGIN + HEADER_DESCRIPTION_LINE * lines(descriptionText, HEADER_DESCRIPTION_COLUMNS)
  return required > AGENTS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(AGENTS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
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
  const hintText = t("settings.agentsBrowserDefaultHint")
  const seat = agentsBrowserDefaultHintCopySeat(hintText)
  const seatStyle = { "--agents-browser-default-hint-copy-seat": `${seat ?? 0}px` } as CSSProperties
  // Hash arrival owns focus (rules heading below), so the view h2 must not
  // also grab it while the viewport scrolls to the rules section.
  const headingRef = useHeadingFocus(location.hash === "")
  const headingText = t("settings.navAgents")
  const descriptionText = t("settings.agentsDescription")
  const headerSeat = agentsSettingsHeaderCopySeat(headingText, descriptionText)
  const headerSeatStyle = {
    "--agents-settings-header-copy-seat": `${headerSeat ?? 0}px`,
  } as CSSProperties
  const {
    status,
    agents,
    announcement,
    statusProps,
    browserDefault,
    hasCompletion,
    currentAgentName,
    retry,
    setDefault,
    clearDefault,
  } = useAgentsSettings()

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

  return (
    <div className="flex flex-col gap-6" data-testid="settings-agents">
      <div
        className={headerSeat === null ? "" : "relative min-h-[var(--agents-settings-header-copy-seat)]"}
        style={headerSeatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none break-words">
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {headerSeat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--agents-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-agents-settings-header-copy"
              props={{ headingText, descriptionText, seat: headerSeat }}
              className="h-[var(--agents-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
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
            onClick={() => retry(() => headingRef.current)}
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
            const isBrowserDefault = browserDefault === agent.id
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
                      disabled={!hasCompletion}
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

      {browserDefault ? (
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

      <div
        className={seat === null ? "" : "relative min-h-[var(--agents-browser-default-hint-copy-seat)]"}
        style={seatStyle}
      >
        <p className="text-xs text-muted break-words">{hintText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--agents-browser-default-hint-copy-seat)]"
          >
            <RuneSurface
              island="openchat-agents-browser-default-hint-copy"
              props={{ hintText, seat }}
              className="h-[var(--agents-browser-default-hint-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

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
