import { useState, type FormEvent } from "react"
import type { EmailSenderPolicy } from "@openchat/contracts"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"
import { formatLists, formatRules, parseLists, parseRules } from "./emailRules"

/**
 * The sender policy editor (#161). Deny-by-default is stated up front: an
 * empty allow list means the agent cannot send anywhere. The parent saves the
 * parsed contract object; this form only owns the text drafts.
 */
export function EmailPolicyForm({
  policy,
  busy,
  problem,
  onSave,
  onCancel,
}: {
  policy: EmailSenderPolicy
  busy: boolean
  problem: AppNotice | null
  onSave(policy: EmailSenderPolicy): void
  onCancel(): void
}) {
  const t = useT()
  const [allow, setAllow] = useState(formatRules(policy.allow))
  const [deny, setDeny] = useState(formatRules(policy.deny))
  const [lists, setLists] = useState(formatLists(policy.recipientLists))
  const [applyToDrafts, setApplyToDrafts] = useState(policy.applyToDrafts)
  const [allowSelf, setAllowSelf] = useState(policy.allowSelf)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSave({
      allow: parseRules(allow),
      deny: parseRules(deny),
      recipientLists: parseLists(lists),
      applyToDrafts,
      allowSelf,
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 rounded-box border border-base-300 p-3">
      <h3 className="text-sm font-semibold">{t("apps.email.policyTitle")}</h3>
      <p className="text-xs text-muted">{t("apps.email.policyHelp")}</p>
      {problem ? <ErrorBanner message={t(problem.key, problem.vars)} /> : null}
      <fieldset disabled={busy} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="email-policy-allow" className="text-sm font-medium">
            {t("apps.email.allow")}
          </label>
          <textarea
            id="email-policy-allow"
            rows={3}
            className="textarea textarea-sm w-full font-mono"
            value={allow}
            onChange={(event) => setAllow(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="email-policy-deny" className="text-sm font-medium">
            {t("apps.email.deny")}
          </label>
          <textarea
            id="email-policy-deny"
            rows={3}
            className="textarea textarea-sm w-full font-mono"
            value={deny}
            onChange={(event) => setDeny(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="email-policy-lists" className="text-sm font-medium">
            {t("apps.email.lists")}
          </label>
          <textarea
            id="email-policy-lists"
            rows={2}
            className="textarea textarea-sm w-full font-mono"
            value={lists}
            onChange={(event) => setLists(event.target.value)}
          />
          <span className="text-xs text-muted">{t("apps.email.listsHelp")}</span>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={applyToDrafts}
            onChange={(event) => setApplyToDrafts(event.target.checked)}
          />
          {t("apps.email.applyToDrafts")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={allowSelf}
            onChange={(event) => setAllowSelf(event.target.checked)}
          />
          {t("apps.email.allowSelf")}
        </label>
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary btn-sm" data-testid="email-policy-save">
            {t(busy ? "apps.email.form.saving" : "apps.email.savePolicy")}
          </button>
          <button type="button" className="btn btn-sm" onClick={onCancel} disabled={busy}>
            {t("apps.email.cancel")}
          </button>
        </div>
      </fieldset>
    </form>
  )
}
