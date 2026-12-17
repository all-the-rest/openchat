import { useId, useMemo, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import type { McpToolPolicy } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"
import {
  buildRunArguments,
  initialRunValues,
  parseToolRunForm,
  runFieldErrors,
  type RunFieldError,
  type ToolRunField,
  type ToolRunValues,
} from "./toolRunFormLogic"

/** The last run outcome of one tool, as the host answered it (bounded text). */
export interface ToolRunOutcome {
  text: string
  truncated: boolean
}

function FieldControl({
  field,
  id,
  value,
  disabled,
  invalid,
  describedBy,
  onString,
  onBoolean,
}: {
  field: ToolRunField
  id: string
  value: string | boolean | undefined
  disabled: boolean
  invalid: boolean
  describedBy?: string
  onString(value: string): void
  onBoolean(value: boolean): void
}) {
  const aria = {
    "aria-invalid": invalid || undefined,
    "aria-required": field.required || undefined,
    "aria-describedby": describedBy,
  }
  if (field.kind === "boolean") {
    return (
      <input
        id={id}
        type="checkbox"
        className="checkbox"
        checked={value === true}
        disabled={disabled}
        {...aria}
        onChange={(event) => onBoolean(event.target.checked)}
      />
    )
  }
  if (field.kind === "enum") {
    return (
      <select
        id={id}
        className="select select-sm w-full"
        value={typeof value === "string" ? value : ""}
        disabled={disabled}
        {...aria}
        onChange={(event) => onString(event.target.value)}
      >
        <option value="" />
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  }
  return (
    <input
      id={id}
      type="text"
      inputMode={
        field.kind === "integer" ? "numeric" : field.kind === "number" ? "decimal" : undefined
      }
      className="input input-sm w-full"
      value={typeof value === "string" ? value : ""}
      disabled={disabled}
      {...aria}
      onChange={(event) => onString(event.target.value)}
    />
  )
}

/**
 * The run form of one tool (#71): fields generated from the host's input
 * schema for the shapes `toolRunForm.ts` can honestly enter, plain text
 * inputs only. An unsupported schema gets an honest note and no form.
 * Results render inside an always-mounted live region as bounded plain
 * text — never HTML, never the upstream error wording — and invalid
 * submits mark the offending field (`aria-invalid`/`aria-describedby`),
 * move focus to the first one, and clear per field as it is edited.
 */
export function ToolRunForm({
  id,
  tool,
  busy,
  outcome,
  error,
  onSubmit,
  onClose,
}: {
  /** Disclosure target of the Run opener's `aria-controls`. */
  id: string
  tool: McpToolPolicy
  busy: boolean
  outcome: ToolRunOutcome | null
  error: AppNotice | null
  onSubmit(args: Record<string, unknown>): void
  onClose(): void
}) {
  const t = useT()
  const formID = useId()
  const form = useMemo(() => parseToolRunForm(tool.inputSchema), [tool.inputSchema])
  const [values, setValues] = useState<ToolRunValues>(() =>
    initialRunValues(form.supported ? form.fields : []),
  )
  const [fieldErrors, setFieldErrors] = useState<Record<string, RunFieldError>>({})

  const edit = (name: string, value: string | boolean) => {
    setValues((current) => ({ ...current, [name]: value }))
    setFieldErrors((current) => {
      if (!(name in current)) return current
      const next = { ...current }
      delete next[name]
      return next
    })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy || !form.supported) return
    const errors = runFieldErrors(form.fields, values)
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      const first = form.fields.find((field) => errors[field.name] !== undefined)
      if (first !== undefined) document.getElementById(`${formID}-${first.name}`)?.focus()
      return
    }
    setFieldErrors({})
    const built = buildRunArguments(form.fields, values)
    if (built.ok) onSubmit(built.arguments)
  }

  const closeButton = (
    <button
      type="button"
      onClick={onClose}
      disabled={busy}
      aria-label={t("apps.toolRun.closeFor", { tool: tool.name })}
      className="btn btn-sm pointer-coarse:min-h-11"
    >
      {t("apps.toolRun.close")}
    </button>
  )

  return (
    <div
      id={id}
      data-testid="apps-tool-run-form"
      className="flex flex-col gap-2 rounded-row border border-subtle bg-surface px-3 py-2"
    >
      <p
        role="status"
        data-testid="apps-tool-run-status"
        className={form.supported ? "sr-only" : "text-sm text-muted"}
      >
        {form.supported ? "" : t("apps.toolRun.unsupportedSchema")}
      </p>
      {!form.supported ? (
        <div>{closeButton}</div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2">
          {form.fields.map((field) => {
            const fieldID = `${formID}-${field.name}`
            const fieldError = fieldErrors[field.name]
            const errorID = `${formID}-${field.name}-error`
            return (
              <div key={field.name} className="flex flex-col gap-1">
                <label htmlFor={fieldID} className="text-sm">
                  {field.name}
                  {field.required ? (
                    <span className="text-muted"> {t("apps.add.required")}</span>
                  ) : null}
                </label>
                <FieldControl
                  field={field}
                  id={fieldID}
                  value={values[field.name]}
                  disabled={busy}
                  invalid={fieldError !== undefined}
                  describedBy={fieldError !== undefined ? errorID : undefined}
                  onString={(value) => edit(field.name, value)}
                  onBoolean={(value) => edit(field.name, value)}
                />
                {fieldError === undefined ? null : (
                  <p id={errorID} className="text-sm text-error">
                    {t(fieldError.key, fieldError.vars)}
                  </p>
                )}
              </div>
            )
          })}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              data-tool-control={`run:${tool.name}`}
              disabled={busy}
              aria-label={t("apps.toolRun.openFor", { tool: tool.name })}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11"
            >
              {busy ? t("apps.toolRun.running") : t("apps.toolRun.openFor", { tool: tool.name })}
            </button>
            {closeButton}
          </div>
        </form>
      )}
      {error === null ? null : (
        <p role="alert" data-testid="apps-tool-run-error" className="text-sm text-error">
          {t(error.key, error.vars)}{" "}
          {error.key === "apps.toolRun.needsApproval" ? (
            <Link
              to="/approvals"
              data-testid="apps-tool-run-approvals-link"
              className="underline underline-offset-2"
            >
              {t("apps.toolRun.openApprovals")}
            </Link>
          ) : null}
        </p>
      )}
      <div
        role="status"
        aria-live="polite"
        data-testid="apps-tool-run-result-region"
        className={outcome === null ? "sr-only" : "flex flex-col gap-1"}
      >
        {outcome === null ? null : (
          <>
            <span className="block text-xs font-medium text-muted">
              {t("apps.toolRun.resultTitle")}
            </span>
            <pre
              data-testid="apps-tool-run-result"
              className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-row border border-subtle bg-app px-2 py-1 text-sm"
            >
              {outcome.text}
            </pre>
            {outcome.truncated ? (
              <p className="text-xs text-muted">{t("apps.toolRun.resultTruncated")}</p>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
