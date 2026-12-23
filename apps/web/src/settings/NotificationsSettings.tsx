import type { PushCategory } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import type { PushApi, PushBrowser } from "../push/client"
import { useHeadingFocus } from "./useSettleFocus"
import { usePushSettings } from "./usePushSettings"

export interface NotificationsSettingsProps {
  /** Injectable so tests can stub the BFF and the browser permission APIs. */
  client?: PushApi
  browser?: PushBrowser
}

const ROW = "flex items-center justify-between gap-4 border-b border-subtle py-3"
const CATEGORY_ROW = "flex items-center justify-between gap-4 border-b border-subtle py-3 pl-4"
const LABEL = "text-sm font-medium"
const DESCRIPTION = "mt-1 text-sm text-secondary"

function Switch({
  testid,
  label,
  checked,
  disabled,
  busy,
  onChange,
  className = "",
}: {
  testid: string
  label: string
  checked: boolean
  disabled: boolean
  busy: boolean
  onChange: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      data-testid={testid}
      aria-label={label}
      aria-checked={checked}
      aria-busy={busy}
      disabled={disabled}
      onClick={onChange}
      className={`toggle toggle-primary shrink-0 pointer-coarse:min-h-11 ${className}`.trim()}
    />
  )
}

/**
 * Notification settings (#76). The push state and actions live in
 * `usePushSettings`; this view only renders them.
 */
export function NotificationsSettings({
  client,
  browser,
}: NotificationsSettingsProps = {}) {
  const t = useT()
  const headingRef = useHeadingFocus()
  const {
    errorKind,
    unsupportedReason,
    preferences,
    busy,
    on,
    denied,
    unsupported,
    controlsDisabled,
    toggleMaster,
    toggleCategory,
    retry,
  } = usePushSettings(client, browser)

  const categories: Array<{ key: PushCategory; label: MessageKey; description: MessageKey }> = [
    { key: "turns", label: "notifications.turns", description: "notifications.turnsDescription" },
    {
      key: "automations",
      label: "notifications.automations",
      description: "notifications.automationsDescription",
    },
    {
      key: "permissions",
      label: "notifications.permissions",
      description: "notifications.permissionsDescription",
    },
  ]

  return (
    <section aria-label={t("notifications.title")} data-testid="notifications-settings">
      <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-secondary outline-none">
        {t("notifications.title")}
      </h2>
      <p className={DESCRIPTION}>{t("notifications.description")}</p>

      {unsupported ? (
        <p className="mt-4 text-sm text-secondary" data-testid="notifications-unsupported">
          {t(unsupportedReason === "notConfigured"
            ? "notifications.notConfigured"
            : "notifications.unsupported")}
        </p>
      ) : null}

      {!unsupported ? (
        <div className="mt-4">
          <div className={ROW}>
            <div className="min-w-0">
              <p className={LABEL}>{t("notifications.master")}</p>
              <p className={DESCRIPTION}>{t("notifications.masterDescription")}</p>
            </div>
            <Switch
              testid="notifications-master"
              label={t("notifications.master")}
              checked={on}
              disabled={controlsDisabled}
              busy={busy}
              onChange={() => void toggleMaster()}
            />
          </div>

          {categories.map((category) => (
            <div className={CATEGORY_ROW} key={category.key}>
              <div className="min-w-0">
                <p className={LABEL}>{t(category.label)}</p>
                <p className={DESCRIPTION}>{t(category.description)}</p>
              </div>
              <Switch
                testid={`notifications-category-${category.key}`}
                label={t(category.label)}
                checked={preferences[category.key]}
                disabled={controlsDisabled || !on}
                busy={busy}
                onChange={() => void toggleCategory(category.key)}
              />
            </div>
          ))}
        </div>
      ) : null}

      {denied ? (
        <p className="mt-4 text-sm text-error" data-testid="notifications-denied">
          {t("notifications.denied")}
        </p>
      ) : null}

      {errorKind ? (
        <div className="mt-4 flex items-center gap-3" data-testid="notifications-error">
          <p className="text-sm text-error">
            {t(errorKind === "load" ? "notifications.loadFailed" : "notifications.error")}
          </p>
          <button
            type="button"
            data-testid="notifications-retry"
            className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            onClick={() => void retry()}
          >
            {t("notifications.retry")}
          </button>
        </div>
      ) : null}

      {!unsupported ? (
        <p className="mt-4 text-sm text-secondary">{t("notifications.backgroundHint")}</p>
      ) : null}
    </section>
  )
}
