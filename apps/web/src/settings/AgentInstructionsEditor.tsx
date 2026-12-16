import type { AgentInfo } from "@openchat/contracts"
import { useEffect, useId, useRef, useState } from "react"
import { api } from "../api/client"
import { ApiError } from "../api/transport"
import { useT } from "../i18n/provider"
import { useSettleFocus } from "./useSettleFocus"

/** Mirrors the host cap in the contracts (`putAgentInstructionsRequestSchema`). */
export const MAX_INSTRUCTIONS_CHARS = 8000

function isUnsupported(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 501 || error.code === "unsupported")
}

function retryAfterSeconds(error: unknown): number | undefined {
  return error instanceof ApiError && error.status === 429 ? (error.retryAfter ?? 60) : undefined
}

/**
 * Per-agent custom instructions (#73): a free-text editor over
 * `get/putAgentInstructions`, with the agent chosen from the host catalogue.
 * Save re-reads the stored text (the host sanitizes on the way out), dirty
 * state gates Save, the over-limit error is tied to the textarea, and a
 * host without the surface (live OpenCode) learns `unsupported` and shows
 * the honest note instead of a dead form. A PUT that succeeds but whose
 * re-read fails is reported as saved-but-stale, not as a failed save.
 */
export function AgentInstructionsEditor() {
  const t = useT()
  const fieldID = useId()
  const textRef = useRef<HTMLTextAreaElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [agentID, setAgentID] = useState<string>("")
  const [loaded, setLoaded] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [unsupported, setUnsupported] = useState(false)
  const [agentsFailed, setAgentsFailed] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  const [savedStale, setSavedStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingTextFocus, setPendingTextFocus] = useState(false)
  const [agentsTick, setAgentsTick] = useState(0)
  const [reloadTick, setReloadTick] = useState(0)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  // Retry focus (#78 mini round): the Retry button unmounts as soon as a
  // reload starts, so park on the always-mounted status region and settle
  // displaced-only after the fetch — back to a restored Retry when it
  // fails again, to the editor heading on success.
  const retryInFlightRef = useRef(false)
  const { statusProps, park, settle } = useSettleFocus([
    agents,
    agentsFailed,
    loadFailed,
    unsupported,
    loaded,
    agentID,
  ])

  useEffect(() => {
    let active = true
    setAgentsFailed(false)
    void api
      .agents()
      .then((list) => {
        if (!active) return
        retryInFlightRef.current = false
        setAgents(list)
        setAgentsFailed(false)
        setAgentID((current) => current || list[0]?.id || "")
      })
      .catch(() => {
        if (!active) return
        retryInFlightRef.current = false
        setAgentsFailed(true)
      })
    return () => {
      active = false
    }
  }, [agentsTick])

  useEffect(() => {
    if (agentID.length === 0) return
    let active = true
    setLoaded(null)
    setLoadFailed(false)
    setUnsupported(false)
    setSaveFailed(false)
    setRetryAfter(undefined)
    setSaved(false)
    setSavedStale(false)
    void api
      .agentInstructions(agentID)
      .then((value) => {
        if (!active) return
        retryInFlightRef.current = false
        setLoaded(value.instructions)
        setDraft(value.instructions)
      })
      .catch((error: unknown) => {
        if (!active) return
        retryInFlightRef.current = false
        if (isUnsupported(error)) setUnsupported(true)
        else setLoadFailed(true)
      })
    return () => {
      active = false
    }
  }, [agentID, reloadTick])

  const overLimit = Array.from(draft).length > MAX_INSTRUCTIONS_CHARS
  const dirty = loaded !== null && draft !== loaded
  const countID = `${fieldID}-count`
  const tooLongID = `${fieldID}-too-long`
  const describedBy = overLimit ? `${countID} ${tooLongID}` : countID

  // Post-commit focus restore: a settle disables the button that held
  // focus, and an rAF from save()'s finally can fire before busy=false
  // commits, losing focus() on the still-disabled textarea for good.
  // Flag the settle instead and act here, after the !busy commit.
  // Displaced-only: never steal focus placed elsewhere during the save.
  useEffect(() => {
    if (!pendingTextFocus || busy) return
    setPendingTextFocus(false)
    const active = document.activeElement
    const displaced =
      active === null ||
      active === document.body ||
      active === saveRef.current ||
      active === cancelRef.current
    if (displaced) textRef.current?.focus()
  }, [pendingTextFocus, busy])

  const save = async () => {
    if (busy || !dirty || overLimit || agentID.length === 0) return
    setBusy(true)
    setSaveFailed(false)
    setRetryAfter(undefined)
    setSaved(false)
    setSavedStale(false)
    let settled = false
    try {
      await api.putAgentInstructions(agentID, draft)
      try {
        // Re-read: the stored text is the host's sanitized answer, not the
        // draft as typed.
        const stored = await api.agentInstructions(agentID)
        setLoaded(stored.instructions)
        setDraft(stored.instructions)
        setSaved(true)
      } catch {
        // The write landed but the current text could not be reloaded:
        // say exactly that instead of claiming the save failed.
        setSavedStale(true)
      }
      settled = true
    } catch (error) {
      setRetryAfter(retryAfterSeconds(error))
      setSaveFailed(true)
    } finally {
      setBusy(false)
      // Save disables itself on success; focus would drop to <body>. Flag
      // the settle for the post-commit effect above (never while busy).
      if (settled) setPendingTextFocus(true)
    }
  }

  const retry = () => {
    retryInFlightRef.current = true
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="instructions-retry"]') ??
        headingRef.current,
      () => !retryInFlightRef.current,
    )
    if (agentsFailed) setAgentsTick((tick) => tick + 1)
    else setReloadTick((tick) => tick + 1)
  }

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

      {agents !== null && agents.length > 0 ? (
        <div className="mt-2 flex items-center gap-2 text-sm">
          <label htmlFor={`${fieldID}-agent`}>{t("settings.instructionsAgent")}</label>
          <select
            id={`${fieldID}-agent`}
            data-testid="instructions-agent"
            className="select select-sm"
            value={agentID}
            disabled={busy}
            onChange={(event) => setAgentID(event.target.value)}
          >
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {unsupported ? (
        <p className="mt-2 text-sm text-muted" data-testid="instructions-unsupported">
          {t("settings.instructionsUnsupported")}
        </p>
      ) : agentsFailed ? (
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
      ) : agents !== null && agents.length === 0 ? (
        <p className="mt-2 text-sm text-muted" data-testid="instructions-no-agents">
          {t("settings.instructionsNoAgents")}
        </p>
      ) : loadFailed ? (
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
            onChange={(event) => {
              setDraft(event.target.value)
              setSaved(false)
              setSavedStale(false)
            }}
          />
          <p id={countID} className="mt-1 text-xs text-muted">
            {`${Array.from(draft).length} / ${MAX_INSTRUCTIONS_CHARS}`}
          </p>
          {overLimit ? (
            <p id={tooLongID} role="alert" className="mt-1 text-xs text-error">
              {t("settings.instructionsTooLong")}
            </p>
          ) : null}
          {saveFailed ? (
            <p role="alert" className="mt-1 text-xs text-error">
              {retryAfter !== undefined
                ? t("api.tooManySeconds", { seconds: retryAfter })
                : t("settings.instructionsFailed")}
            </p>
          ) : null}
          {savedStale ? (
            <p role="status" className="mt-1 text-xs text-muted">
              {t("settings.instructionsSavedStale")}
            </p>
          ) : null}
          {saved ? (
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
              onClick={() => void save()}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {t("settings.instructionsSave")}
            </button>
            <button
              type="button"
              ref={cancelRef}
              data-testid="instructions-cancel"
              disabled={busy || !dirty}
              onClick={() => {
                setDraft(loaded)
                setSaveFailed(false)
                setRetryAfter(undefined)
                // Cancel disables itself via dirty=false: same post-commit
                // restore as a settled save, no rAF on a disabling target.
                setPendingTextFocus(true)
              }}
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
