import { useEffect, useMemo, useState } from "react"
import type { PushCategory, PushPreferences } from "@openchat/contracts"
import {
  browserPushEnv,
  loadPushState,
  pushApi,
} from "../push/client"
import type { PushApi, PushBrowser } from "../push/client"

export type PushMode = "loading" | "off" | "on" | "denied" | "error" | "unsupported"
export type PushErrorKind = "load" | "update" | null
export type UnsupportedReason = "unsupported" | "notConfigured"

export interface PushSettings {
  mode: PushMode
  errorKind: PushErrorKind
  unsupportedReason: UnsupportedReason
  preferences: PushPreferences
  busy: boolean
  on: boolean
  denied: boolean
  unsupported: boolean
  controlsDisabled: boolean
  toggleMaster: () => Promise<void>
  toggleCategory: (category: PushCategory) => Promise<void>
  retry: () => Promise<void>
}

/**
 * Push notification state and actions (#76), shared by the React settings view
 * and the Rune parity island. Loading is read-only: no permission prompt
 * happens until the master switch is turned on. The browser APIs stay here;
 * a Rune island only renders the returned state and asks for these actions.
 */
export function usePushSettings(
  client: PushApi = pushApi,
  browser?: PushBrowser,
): PushSettings {
  const environment = useMemo(() => browser ?? browserPushEnv(), [browser])
  const [mode, setMode] = useState<PushMode>("loading")
  const [errorKind, setErrorKind] = useState<PushErrorKind>(null)
  const [failedAction, setFailedAction] = useState<"master" | PushCategory | null>(null)
  const [publicKey, setPublicKey] = useState("")
  const [unsupportedReason, setUnsupportedReason] = useState<UnsupportedReason>("unsupported")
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

  return {
    mode,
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
  }
}
