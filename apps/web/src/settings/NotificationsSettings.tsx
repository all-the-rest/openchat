import { useEffect, useMemo, useState } from "react"
import type { PushCategory, PushPreferences } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import {
  browserPushEnv,
  loadPushState,
  pushApi,
} from "../push/client"
import type { PushApi, PushBrowser } from "../push/client"
import { useHeadingFocus } from "./useSettleFocus"

type Mode = "loading" | "off" | "on" | "denied" | "error" | "unsupported"
type ErrorKind = "load" | "update" | null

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
 * Notification settings (#76). Load is read-only: no permission prompt happens
 * until the master switch is clicked. Categories are server-side preferences
 * and stay disabled while the master is off or a request is in flight.
 */
export function NotificationsSettings({
  client = pushApi,
  browser,
}: NotificationsSettingsProps = {}) {
  const t = useT()
  const headingRef = useHeadingFocus()
  const environment = useMemo(() => browser ?? browserPushEnv(), [browser])
  const [mode, setMode] = useState<Mode>("loading")
  const [errorKind, setErrorKind] = useState<ErrorKind>(null)
  const [failedAction, setFailedAction] = useState<"master" | PushCategory | null>(null)
  const [publicKey, setPublicKey] = useState("")
  const [unsupportedReason, setUnsupportedReason] = useState<"unsupported" | "notConfigured">(
    "unsupported",
  )
  const [preferences, setPreferences] = useState<PushPreferences>({
    enabled: false, turns: true, automations: true, permissions: true,
  })

  useEffect(() => {
    let active = true
    void loadPushState(client, environment).then((state) => {
      if (!active) return
      setPublicKey(state.publicKey)
      setPreferences(state.preferences ?? {
        enabled: false, turns: true, automations: true, permissions: true,
      })
      if (!state.supported || !state.publicKey) {
        setMode("unsupported")
        setUnsupportedReason(state.supported ? "notConfigured" : "unsupported")
      } else if (state.preferences === null) {
        setMode("error")
        setErrorKind("load")
      } else if (state.permission === "denied") {
        setMode("denied")
      } else {
        setMode(state.preferences.enabled ? "on" : "off")
      }
    })
    return () => {
      active = false
    }
  }, [client, environment])

  function rememberFailure(previous: "on" | "off", action: "master" | PushCategory): void {
    setMode(previous)
    setErrorKind("update")
    setFailedAction(action)
  }

  async function toggleMaster(): Promise<void> {
    if (mode !== "on" && mode !== "off") return
    const from = mode
    setErrorKind(null)
    setMode("loading")
    try {
      if (from === "on") {
        const endpoint = await environment.currentEndpoint()
        if (endpoint) {
          await environment.unsubscribe(endpoint)
          await client.unsubscribePush(endpoint)
        }
        const next = { ...preferences, enabled: false }
        setPreferences(await client.setPushPreferences(next))
        setMode("off")
        return
      }
      const permission = await environment.requestPermission()
      if (permission === "denied") {
        setMode("denied")
        return
      }
      if (permission !== "granted") {
        setMode("off")
        return
      }
      const key = publicKey || (await client.vapidPublicKey()).publicKey
      if (!key) {
        setPublicKey("")
        setUnsupportedReason("notConfigured")
        setMode("unsupported")
        return
      }
      const subscription = await environment.subscribe(key)
      await client.subscribePush(subscription)
      const next = { ...preferences, enabled: true }
      setPreferences(await client.setPushPreferences(next))
      setMode("on")
    } catch {
      rememberFailure(from, "master")
    }
  }

  async function toggleCategory(category: PushCategory): Promise<void> {
    if (mode !== "on") return
    const before = mode
    setErrorKind(null)
    setMode("loading")
    try {
      const next = { ...preferences, [category]: !preferences[category] }
      setPreferences(await client.setPushPreferences(next))
      setMode(before)
    } catch {
      rememberFailure(before, category)
    }
  }

  const busy = mode === "loading"
  const on = mode === "on"
  const controlsDisabled = busy || mode === "denied" || mode === "unsupported"
  const denied = mode === "denied"
  const unsupported = mode === "unsupported"
  async function retry(): Promise<void> {
    setErrorKind(null)
    if (errorKind === "update" && failedAction !== null) {
      if (failedAction === "master") await toggleMaster()
      else await toggleCategory(failedAction)
      return
    }
    setMode("loading")
    const state = await loadPushState(client, environment)
    setPublicKey(state.publicKey)
    setPreferences(state.preferences ?? preferences)
    if (!state.supported || !state.publicKey) {
      setMode("unsupported")
      setUnsupportedReason(state.supported ? "notConfigured" : "unsupported")
    } else if (state.preferences === null) {
      setMode("error")
      setErrorKind("load")
    } else if (state.permission === "denied") {
      setMode("denied")
    } else {
      setMode(state.preferences.enabled ? "on" : "off")
    }
  }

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
