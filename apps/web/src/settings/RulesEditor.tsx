import type { CustomRule } from "@openchat/contracts"
import { useId, useRef, useState, type MouseEvent } from "react"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { RuleForm } from "./RuleForm"
import { useSettleFocus } from "./useSettleFocus"
import { MODE_LABEL, patternSummary } from "./ruleDraft"
import { useRules } from "./useRules"

/**
 * Custom-rules editor (#73): add/edit/delete over the rules CRUD with the
 * four backend modes shown in their exact vocabulary. Delete confirms
 * inline with focus moved into the confirm (safe action first); every
 * write re-reads the list and reports a re-read failure as saved-but-stale;
 * a host without the surface learns `unsupported` and withdraws the form.
 * The state and the API round-trips live in `useRules`; this view owns the
 * focus lifecycle.
 */
export function RulesEditor() {
  const t = useT()
  const baseID = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const r = useRules()
  const { rules, unsupported, loadFailed, draft, editingID, confirmDeleteID } = r
  // Retry focus (#78 mini round): park before reloading, then settle
  // displaced-only — restored Retry on failure-again, heading on success.
  // The delete settle below reuses this machinery instead of a rAF guess:
  // rAF is a paint deadline, not a commit guarantee (CI flake, doc 48).
  const [retryTick, setRetryTick] = useState(0)
  const retryInFlightRef = useRef(false)
  const deleteInFlightRef = useRef(false)
  const { statusProps, park, settle } = useSettleFocus([
    loadFailed, rules, unsupported, retryTick, r.deleteTick,
  ])

  const field = (id: string) => `${baseID}-${id}`
  const afterRender = (run: () => void) => requestAnimationFrame(run)
  const focusFormField = (id: "tool" | "server") =>
    document.getElementById(field(id))?.focus()
  const focusRowButton = (ruleID: string, testid: string) =>
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-rule-id="${ruleID}"] [data-testid="${testid}"]`)
      ?.focus()
  const deleteFallbackTarget = (index: number) => {
    const rows = rootRef.current?.querySelectorAll<HTMLElement>('[data-testid="rule-row"]')
    const row = rows?.[Math.min(Math.max(index, 0), (rows?.length ?? 1) - 1)]
    return row?.querySelector<HTMLElement>('[data-testid="rule-delete"]') ?? headingRef.current
  }

  const retryRules = async () => {
    retryInFlightRef.current = true
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="rules-retry"]') ??
        headingRef.current,
      () => !retryInFlightRef.current,
    )
    await r.reload()
    retryInFlightRef.current = false
    // A failed-again reload may not change loadFailed/rules, so tick to
    // re-run the settle check now that the flight is over.
    setRetryTick((tick) => tick + 1)
  }

  const startEdit = (rule: CustomRule) => {
    r.startEdit(rule)
    afterRender(() => focusFormField("tool"))
  }

  const cancelEdit = (returnToID?: string) => {
    const id = returnToID ?? editingID
    r.cancelEdit()
    if (id) afterRender(() => focusRowButton(id, "rule-edit"))
  }

  const save = async () => {
    const outcome = await r.save()
    if (outcome === null) return
    if (outcome.kind === "invalid") {
      afterRender(() => focusFormField(outcome.field))
      return
    }
    const wasEditingID = outcome.wasEditingID
    afterRender(() => {
      if (wasEditingID !== null) focusRowButton(wasEditingID, "rule-edit")
      else focusFormField("tool")
    })
  }

  const requestDelete = (event: MouseEvent<HTMLButtonElement>, id: string) => {
    const row = event.currentTarget.closest("li")
    r.requestDelete(id)
    afterRender(() => row?.querySelector<HTMLElement>('[data-testid="rule-delete-cancel"]')?.focus())
  }

  const cancelDelete = (event: MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest("li")
    r.cancelDelete()
    afterRender(() => row?.querySelector<HTMLElement>('[data-testid="rule-delete"]')?.focus())
  }

  const remove = async (id: string) => {
    deleteInFlightRef.current = true
    const outcome = await r.remove(id)
    deleteInFlightRef.current = false
    if (outcome === null) return
    // Registered only after reload() has settled, so the settle effect
    // runs post-commit (retryRules precedent): successor row's Delete,
    // the heading when the last row went — or, on failure, back to the
    // still-open confirm's Cancel instead of stranding focus on <body>
    // when the disabled Confirm drops it.
    if (outcome.fallbackIndex !== undefined) {
      const targetIndex = outcome.fallbackIndex
      settle(
        () => deleteFallbackTarget(targetIndex),
        () => !deleteInFlightRef.current,
      )
    } else if (outcome.deleteFailed) {
      settle(
        () =>
          rootRef.current?.querySelector<HTMLElement>(
            '[data-testid="rule-delete-cancel"]',
          ) ?? headingRef.current,
        () => !deleteInFlightRef.current,
      )
    }
  }

  return (
    <div ref={rootRef} data-testid="rules-editor" className="mt-4">
      <h4 ref={headingRef} tabIndex={-1} className="text-sm font-medium outline-none">
        {t("settings.rules")}
      </h4>
      <p className="mt-1 text-xs text-muted">{t("settings.rulesHint")}</p>
      <p className="mt-1 text-xs">
        <Link
          to="/apps"
          className="inline-flex min-h-11 items-center underline-offset-2 hover:underline lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.appsLink")}
        </Link>
      </p>
      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        data-testid="rules-status"
        className="min-h-5 text-sm outline-none"
      />

      {unsupported ? (
        <p className="mt-2 text-sm text-muted" data-testid="rules-unsupported">
          {t("settings.rulesUnsupported")}
        </p>
      ) : loadFailed && rules === null ? (
        <div className="mt-2">
          <p role="alert" className="text-sm text-error">
            {t("settings.rulesLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="rules-retry"
            onClick={() => void retryRules()}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : rules === null ? (
        <p className="mt-2 text-sm text-muted">{t("settings.loading")}</p>
      ) : (
        <>
          {rules.length === 0 ? (
            <p className="mt-2 text-sm text-muted">{t("settings.rulesEmpty")}</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {rules.map((rule) => {
                const summary = patternSummary(rule)
                const confirming = confirmDeleteID === rule.id
                return (
                  <li
                    key={rule.id}
                    data-rule-id={rule.id}
                    data-testid="rule-row"
                    className="rounded-card border border-subtle bg-surface p-3 text-sm"
                  >
                    <p className="break-words font-medium">{summary}</p>
                    <p className="mt-1 text-xs text-muted">{t(MODE_LABEL[rule.mode])}</p>
                    {rule.note ? <p className="mt-1 break-words text-xs">{rule.note}</p> : null}
                    {confirming ? (
                      <div data-testid="rule-delete-confirm" className="mt-2">
                        <p className="text-xs font-medium">{t("settings.ruleDeleteConfirm")}</p>
                        <p className="mt-1 text-xs text-muted">{t("settings.ruleDeleteBody")}</p>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            data-testid="rule-delete-confirm-button"
                            aria-label={`${t("settings.ruleDelete")} ${summary}`}
                            disabled={r.busy}
                            onClick={() => void remove(rule.id)}
                            className="btn btn-error btn-xs pointer-coarse:min-h-11"
                          >
                            {t("settings.ruleDelete")}
                          </button>
                          <button
                            type="button"
                            data-testid="rule-delete-cancel"
                            aria-label={`${t("settings.ruleCancel")} ${summary}`}
                            disabled={r.busy}
                            onClick={cancelDelete}
                            className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
                          >
                            {t("settings.ruleCancel")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          data-testid="rule-edit"
                          aria-label={`${t("settings.ruleEdit")} ${summary}`}
                          disabled={r.busy}
                          onClick={() => startEdit(rule)}
                          className="btn btn-xs pointer-coarse:min-h-11"
                        >
                          {t("settings.ruleEdit")}
                        </button>
                        <button
                          type="button"
                          data-testid="rule-delete"
                          aria-label={`${t("settings.ruleDelete")} ${summary}`}
                          disabled={r.busy}
                          onClick={(event) => requestDelete(event, rule.id)}
                          className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
                        >
                          {t("settings.ruleDelete")}
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {r.deleteFailed ? (
            <p role="alert" className="mt-2 text-xs text-error">
              {r.retryAfter !== undefined
                ? t("api.tooManySeconds", { seconds: r.retryAfter })
                : t("settings.rulesDeleteFailed")}
            </p>
          ) : null}
          {r.savedStale ? (
            <p role="status" className="mt-2 text-xs text-muted">
              {t("settings.rulesSavedStale")}
            </p>
          ) : null}

          <RuleForm
            baseID={baseID}
            draft={draft}
            busy={r.busy}
            editingID={editingID}
            fieldError={r.fieldError}
            retryAfter={r.retryAfter}
            saveFailed={r.saveFailed}
            onDraftChange={r.changeDraft}
            onSave={() => void save()}
            onCancel={() => cancelEdit()}
          />
        </>
      )}
    </div>
  )
}
