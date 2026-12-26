import { useEffect, useId, useRef } from "react"
import { useT } from "../i18n/provider"
import { useSettleFocus } from "./useSettleFocus"
import { MAX_INSTRUCTIONS_CHARS, useAgentInstructions } from "./useAgentInstructions"

/**
 * Per-agent custom instructions (#73): a free-text editor over
 * `get/putAgentInstructions`, with the agent chosen from the host catalogue.
 * Save re-reads the stored text (the host sanitizes on the way out), dirty
 * state gates Save, the over-limit error is tied to the textarea, and a
 * host without the surface (live OpenCode) learns `unsupported` and shows
 * the honest note instead of a dead form. A PUT that succeeds but whose
 * re-read fails is reported as saved-but-stale, not as a failed save.
 * The state and the API round-trip live in `useAgentInstructions`.
 */
export function AgentInstructionsEditor() {
  const t = useT()
  const fieldID = useId()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const s = useAgentInstructions()
  const { agentID, loaded, draft, busy, overLimit, dirty } = s
  const { pendingTextFocus, consumePendingTextFocus } = s
  // Retry focus (#78 mini round): the Retry button unmounts as soon as a
  // reload starts, so park on the always-mounted status region and settle
  // displaced-only after the fetch — back to a restored Retry when it
  // fails again, to the editor heading on success.
  const { statusProps, park, settle } = useSettleFocus([
    s.agents,
    s.agentsFailed,
    s.loadFailed,
    s.unsupported,
    loaded,
    agentID,
  ])

  // Post-commit focus restore: a settle disables the button that held
  // focus, and an rAF from save()'s finally can fire before busy=false
  // commits, losing focus() on the still-disabled textarea for good.
  // Flag the settle instead and act here, after the !busy commit.
  // Displaced-only: never steal focus placed elsewhere during the save.
  useEffect(() => {
    if (!pendingTextFocus || busy) return
    consumePendingTextFocus()
    const active = document.activeElement
    const displaced =
      active === null ||
      active === document.body ||
      active === saveRef.current ||
      active === cancelRef.current
    if (displaced) textRef.current?.focus()
  }, [pendingTextFocus, busy, consumePendingTextFocus])

  const retry = () => {
    park()
    s.retry()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="instructions-retry"]') ??
        headingRef.current,
      () => !s.retryInFlightRef.current,
    )
  }

  const countID = `${fieldID}-count`
  const tooLongID = `${fieldID}-too-long`
  const describedBy = overLimit ? `${countID} ${tooLongID}` : countID

  return (
    <div data-testid="instructions-editor" className="mt-4">
      <h4 ref={headingRef} tabIndex={-1} className="text-sm font-medium outline-none">
        {t("settings.instructionsLabel", { agent: agentID || "…" })}
      </h4>
      <p className="mt-1 text-xs text-muted">{t("settings.instructionsHint")}</p>
      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        data-testid="instructions-status"
        className="min-h-5 text-sm outline-none"
      />

      {s.agents !== null && s.agents.length > 0 ? (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <label htmlFor={`${fieldID}-agent`}>{t("settings.instructionsAgent")}</label>
          <select
            id={`${fieldID}-agent`}
            data-testid="instructions-agent"
            className="select select-sm"
            value={agentID}
            disabled={busy}
            onChange={(event) => s.selectAgent(event.target.value)}
          >
            {s.agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {s.unsupported ? (
        <p className="mt-2 text-sm text-muted" data-testid="instructions-unsupported">
          {t("settings.instructionsUnsupported")}
        </p>
      ) : s.agentsFailed ? (
        <div className="mt-2">
          <p role="alert" className="text-sm text-error">
            {t("settings.instructionsLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="instructions-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : s.agents !== null && s.agents.length === 0 ? (
        <p className="mt-2 text-sm text-muted" data-testid="instructions-no-agents">
          {t("settings.instructionsNoAgents")}
        </p>
      ) : s.loadFailed ? (
        <div className="mt-2">
          <p role="alert" className="text-sm text-error">
            {t("settings.instructionsLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="instructions-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : loaded === null ? (
        <p className="mt-2 text-sm text-muted">{t("settings.loading")}</p>
      ) : (
        <>
          <label htmlFor={`${fieldID}-text`} className="sr-only">
            {t("settings.instructionsLabel", { agent: agentID })}
          </label>
          <textarea
            id={`${fieldID}-text`}
            ref={textRef}
            data-testid="instructions-text"
            className="mt-2 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
            rows={5}
            value={draft}
            disabled={busy}
            placeholder={t("settings.instructionsPlaceholder")}
            aria-invalid={overLimit || undefined}
            aria-describedby={describedBy}
            onChange={(event) => s.setDraft(event.target.value)}
          />
          <p id={countID} className="mt-1 text-xs text-muted">
            {`${Array.from(draft).length} / ${MAX_INSTRUCTIONS_CHARS}`}
          </p>
          {overLimit ? (
            <p id={tooLongID} role="alert" className="mt-1 text-xs text-error">
              {t("settings.instructionsTooLong")}
            </p>
          ) : null}
          {s.saveFailed ? (
            <p role="alert" className="mt-1 text-xs text-error">
              {s.retryAfter !== undefined
                ? t("api.tooManySeconds", { seconds: s.retryAfter })
                : t("settings.instructionsFailed")}
            </p>
          ) : null}
          {s.savedStale ? (
            <p role="status" className="mt-1 text-xs text-muted">
              {t("settings.instructionsSavedStale")}
            </p>
          ) : null}
          {s.saved ? (
            <p role="status" className="mt-1 text-xs text-success">
              {t("settings.instructionsSaved")}
            </p>
          ) : null}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              ref={saveRef}
              data-testid="instructions-save"
              disabled={busy || !dirty || overLimit}
              onClick={() => void s.save()}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {t("settings.instructionsSave")}
            </button>
            <button
              type="button"
              ref={cancelRef}
              data-testid="instructions-cancel"
              disabled={busy || !dirty}
              onClick={s.cancel}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("settings.instructionsCancel")}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
