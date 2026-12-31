import type { FormEvent, RefObject } from "react"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"
import type {
  AddAuthMode,
  AddServerDraft,
  AddServerErrors,
  AddServerField,
} from "./validation"

/** Fields the parent draft updates one at a time (and whose error clears). */
export type AddServerTextField = Extract<
  AddServerField,
  "name" | "description" | "url" | "headerName" | "authValue"
>

/**
 * The create form of the add dialog (#70): presentational only. The parent
 * owns the draft — including the credential, which lives here as a password
 * field until the submit answers — and every error mapping.
 */
export function AddServerForm({
  draft,
  errors,
  acknowledged,
  creating,
  submitDisabled = false,
  serverError,
  nameRef,
  onChange,
  onAuthMode,
  onAck,
  onSubmit,
  onCancel,
}: {
  draft: AddServerDraft
  errors: AddServerErrors
  acknowledged: boolean
  creating: boolean
  /** Capability withdrawn mid-session (learned unsupported): no resubmit. */
  submitDisabled?: boolean
  serverError: AppNotice | null
  nameRef: RefObject<HTMLInputElement | null>
  onChange(field: AddServerTextField, value: string): void
  onAuthMode(mode: AddAuthMode): void
  onAck(checked: boolean): void
  onSubmit(): void
  onCancel(): void
}) {
  const t = useT()

  const fieldError = (field: AddServerField) => {
    const key = errors[field]
    return key === undefined ? null : (
      <p id={`apps-add-${field}-error`} className="text-xs text-error">
        {t(key)}
      </p>
    )
  }

  const describedBy = (field: AddServerField, hintId?: string) => {
    const ids = [hintId, errors[field] ? `apps-add-${field}-error` : undefined]
    return ids.filter((id) => id !== undefined).join(" ") || undefined
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit()
  }

  const required = (
    <span className="text-muted"> {t("apps.add.required")}</span>
  )

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <fieldset disabled={creating} className="flex flex-col gap-3">
        <legend className="sr-only">{t("apps.add.title")}</legend>
        <div className="flex flex-col gap-1">
          <label htmlFor="apps-add-name" className="text-sm font-medium">
            {t("apps.add.name")}
            {required}
          </label>
          <input
            id="apps-add-name"
            ref={nameRef}
            type="text"
            aria-required="true"
            value={draft.name}
            onChange={(event) => onChange("name", event.target.value)}
            aria-invalid={errors.name !== undefined}
            aria-describedby={describedBy("name", "apps-add-name-hint")}
            className="input input-sm w-full"
          />
          <span id="apps-add-name-hint" className="text-xs text-muted">
            {t("apps.add.nameHint")}
          </span>
          {fieldError("name")}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="apps-add-description" className="text-sm font-medium">
            {t("apps.add.description")}
          </label>
          <input
            id="apps-add-description"
            type="text"
            value={draft.description}
            onChange={(event) => onChange("description", event.target.value)}
            aria-invalid={errors.description !== undefined}
            aria-describedby={describedBy("description")}
            className="input input-sm w-full"
          />
          {fieldError("description")}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="apps-add-url" className="text-sm font-medium">
            {t("apps.add.url")}
            {required}
          </label>
          <input
            id="apps-add-url"
            type="text"
            inputMode="url"
            aria-required="true"
            value={draft.url}
            onChange={(event) => onChange("url", event.target.value)}
            aria-invalid={errors.url !== undefined}
            aria-describedby={describedBy("url", "apps-add-url-hint")}
            className="input input-sm w-full"
          />
          <span id="apps-add-url-hint" className="text-xs text-muted">
            {t("apps.add.urlHint")} {t("apps.add.privateNetworkHint")}
          </span>
          {fieldError("url")}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="apps-add-auth" className="text-sm font-medium">
            {t("apps.add.auth")}
          </label>
          <select
            id="apps-add-auth"
            value={draft.authMode}
            aria-describedby="apps-add-auth-hint"
            onChange={(event) => onAuthMode(event.target.value as AddAuthMode)}
            className="select select-sm w-full"
          >
            <option value="none">{t("apps.add.authNone")}</option>
            <option value="bearer">{t("apps.add.authBearer")}</option>
            <option value="header">{t("apps.add.authHeader")}</option>
          </select>
          <span id="apps-add-auth-hint" className="text-xs text-muted">
            {t("apps.add.oauthNote")}
          </span>
        </div>

        {draft.authMode === "header" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="apps-add-headerName" className="text-sm font-medium">
              {t("apps.add.authHeaderName")}
              {required}
            </label>
            <input
              id="apps-add-headerName"
              type="text"
              aria-required="true"
              value={draft.headerName}
              onChange={(event) => onChange("headerName", event.target.value)}
              aria-invalid={errors.headerName !== undefined}
              aria-describedby={describedBy("headerName", "apps-add-headerName-hint")}
              className="input input-sm w-full"
            />
            <span id="apps-add-headerName-hint" className="text-xs text-muted">
              {t("apps.add.authHeaderNameHint")}
            </span>
            {fieldError("headerName")}
          </div>
        ) : null}

        {draft.authMode === "none" ? null : (
          <div className="flex flex-col gap-1">
            <label htmlFor="apps-add-authValue" className="text-sm font-medium">
              {t("apps.add.authValue")}
              {required}
            </label>
            <input
              id="apps-add-authValue"
              type="password"
              autoComplete="off"
              aria-required="true"
              value={draft.authValue}
              onChange={(event) => onChange("authValue", event.target.value)}
              aria-invalid={errors.authValue !== undefined}
              aria-describedby={describedBy("authValue", "apps-add-authValue-hint")}
              className="input input-sm w-full"
            />
            <span id="apps-add-authValue-hint" className="text-xs text-muted">
              {t("apps.add.authValueHint")}
            </span>
            {fieldError("authValue")}
          </div>
        )}

        <label id="apps-add-ack-label" className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="apps-add-ack"
            checked={acknowledged}
            onChange={(event) => onAck(event.target.checked)}
            className="checkbox checkbox-sm mt-0.5"
          />
          <span>{t("apps.add.riskAck")}</span>
        </label>
      </fieldset>

      {serverError === null ? null : (
        <ErrorBanner message={t(serverError.key, serverError.vars)} />
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={creating}
          className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
        >
          {t("apps.add.cancel")}
        </button>
        <button
          type="submit"
          data-testid="apps-add-submit"
          aria-describedby="apps-add-ack-label"
          disabled={creating || !acknowledged || submitDisabled}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {creating ? t("apps.add.submitting") : t("apps.add.submit")}
        </button>
      </div>
    </form>
  )
}
