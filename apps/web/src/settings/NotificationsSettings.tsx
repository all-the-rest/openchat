import type { PushCategory } from "@openchat/contracts"
import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import type { PushApi, PushBrowser } from "../push/client"
import { RuneSurface } from "../rune/RuneSurface"
import { useHeadingFocus } from "./useSettleFocus"
import { usePushSettings } from "./usePushSettings"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `notifications_settings_header_copy.rs`: 20 heading /
// description columns = 14.40 pt/col (> 10.5 pt em at 14 px `text-sm`).
const HEADING_COLUMNS = 20
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const NOTIFICATIONS_SETTINGS_HEADER_COPY_MIN_SEAT = 44
export const NOTIFICATIONS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `notifications_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function notificationsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > NOTIFICATIONS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(NOTIFICATIONS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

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

  const headingText = t("notifications.title")
  const descriptionText = t("notifications.description")
  const seat = notificationsSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--notifications-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <section aria-label={headingText} data-testid="notifications-settings">
      <div
        className={seat === null ? "" : "relative min-h-[var(--notifications-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-sm font-semibold text-secondary outline-none break-words">
          {headingText}
        </h2>
        <p className={`${DESCRIPTION} break-words`}>{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--notifications-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-notifications-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--notifications-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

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
