import { CUSTOM_RULE_MODES } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import {
  MODE_HINT,
  MODE_LABEL,
  draftPatternSummary,
  type Draft,
  type DraftFieldError,
} from "./ruleDraft"

interface RuleFormProps {
  baseID: string
  draft: Draft
  busy: boolean
  editingID: string | null
  fieldError: DraftFieldError | null
  retryAfter: number | undefined
  saveFailed: boolean
  onDraftChange(draft: Draft): void
  onSave(): void
  onCancel(): void
}

/**
 * Add/edit form of the custom-rules editor (#73 fix round): the tool is
 * marked required, validation is tied to its field (`aria-invalid` +
 * `aria-describedby`), an `auto` draft previews its pattern before saving
 * and warns when an empty resource makes it match any resource.
 */
export function RuleForm({
  baseID,
  draft,
  busy,
  editingID,
  fieldError,
  retryAfter,
  saveFailed,
  onDraftChange,
  onSave,
  onCancel,
}: RuleFormProps) {
  const t = useT()
  const field = (id: string) => `${baseID}-${id}`
  const toolInvalid = fieldError?.field === "tool"
  const serverInvalid = fieldError?.field === "server"
  const preview = draftPatternSummary(draft)

  return (
    <div className="mt-4 flex flex-col gap-3" data-testid="rule-form">
      <div>
        <label htmlFor={field("tool")} className="text-sm">
          {t("settings.ruleTool")} {t("settings.ruleRequired")}
        </label>
        <input
          id={field("tool")}
          data-testid="rule-tool"
          type="text"
          maxLength={128}
          value={draft.tool}
          disabled={busy}
          aria-required="true"
          aria-invalid={toolInvalid || undefined}
          aria-describedby={toolInvalid ? field("tool-error") : undefined}
          onChange={(event) => onDraftChange({ ...draft, tool: event.target.value })}
          className="mt-1 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
        />
      </div>
      <div>
        <label htmlFor={field("server")} className="text-sm">
          {t("settings.ruleServer")}
        </label>
        <input
          id={field("server")}
          data-testid="rule-server"
          type="text"
          maxLength={128}
          value={draft.server}
          disabled={busy}
          aria-invalid={serverInvalid || undefined}
          aria-describedby={serverInvalid ? field("server-error") : undefined}
          onChange={(event) => onDraftChange({ ...draft, server: event.target.value })}
          className="mt-1 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
        />
      </div>
      <div>
        <label htmlFor={field("resource")} className="text-sm">
          {t("settings.ruleResource")}
        </label>
        <input
          id={field("resource")}
          data-testid="rule-resource"
          type="text"
          maxLength={512}
          value={draft.resource}
          disabled={busy}
          aria-describedby={`${field("resource")}-hint`}
          onChange={(event) => onDraftChange({ ...draft, resource: event.target.value })}
          className="mt-1 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
        />
        <p id={`${field("resource")}-hint`} className="mt-1 text-xs text-muted">
          {t("settings.ruleResourceHint")}
        </p>
      </div>
      <div>
        <label htmlFor={field("mode")} className="text-sm">
          {t("settings.ruleMode")}
        </label>
        <select
          id={field("mode")}
          data-testid="rule-mode"
          className="select select-sm mt-1 w-full"
          value={draft.mode}
          disabled={busy}
          aria-describedby={`${field("mode")}-hint`}
          onChange={(event) =>
            onDraftChange({ ...draft, mode: event.target.value as Draft["mode"] })
          }
        >
          {CUSTOM_RULE_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(MODE_LABEL[mode])}
            </option>
          ))}
        </select>
        <p id={`${field("mode")}-hint`} className="mt-1 text-xs text-muted">
          {t(MODE_HINT[draft.mode])}
        </p>
        {draft.mode === "auto" ? (
          <>
            {preview.length > 0 ? (
              <p className="mt-1 break-words text-xs text-muted">
                {t("settings.rulePatternPreview", { pattern: preview })}
              </p>
            ) : null}
            {draft.resource.trim().length === 0 ? (
              <p className="mt-1 text-xs text-muted">{t("settings.ruleAutoAnyResource")}</p>
            ) : null}
          </>
        ) : null}
      </div>
      <div>
        <label htmlFor={field("note")} className="text-sm">
          {t("settings.ruleNote")}
        </label>
        <input
          id={field("note")}
          data-testid="rule-note"
          type="text"
          maxLength={1000}
          value={draft.note}
          disabled={busy}
          onChange={(event) => onDraftChange({ ...draft, note: event.target.value })}
          className="mt-1 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm"
        />
      </div>
      {fieldError ? (
        <p id={field(`${fieldError.field}-error`)} role="alert" className="text-xs text-error">
          {t(fieldError.key)}
        </p>
      ) : null}
      {saveFailed ? (
        <p role="alert" className="text-xs text-error">
          {retryAfter !== undefined
            ? t("api.tooManySeconds", { seconds: retryAfter })
            : t("settings.rulesFailed")}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="rule-save"
          disabled={busy}
          onClick={onSave}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {editingID === null ? t("settings.ruleAdd") : t("settings.ruleSave")}
        </button>
        {editingID !== null ? (
          <button
            type="button"
            data-testid="rule-cancel-edit"
            disabled={busy}
            onClick={onCancel}
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
          >
            {t("settings.ruleCancel")}
          </button>
        ) : null}
      </div>
    </div>
  )
}
