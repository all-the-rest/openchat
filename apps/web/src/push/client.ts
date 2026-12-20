/**
 * Browser-side Web Push helpers (#76).
 *
 * The permission dialog is only ever requested by the master toggle's click
 * handler, never on load. Everything else is a same-origin BFF call through the
 * existing API client. The interface is injectable so component tests can model
 * granted/denied/unsupported browsers without a real push service.
 */
import type { PushPreferences, PushSubscriptionInput } from "@openchat/contracts"
import { api } from "../api/client"

export interface PushApi {
  vapidPublicKey(): Promise<{ publicKey: string }>
  subscribePush(subscription: PushSubscriptionInput): Promise<unknown>
  unsubscribePush(endpoint: string): Promise<unknown>
  pushPreferences(): Promise<PushPreferences>
  setPushPreferences(preferences: PushPreferences): Promise<PushPreferences>
}

/** The real BFF surface; tests pass a stub with the same shape. */
export const pushApi: PushApi = api

export interface PushBrowser {
  supported(): boolean
  permission(): NotificationPermission
  /** Must be called only from the toggle's click handler. */
  requestPermission(): Promise<NotificationPermission>
  subscribe(publicKey: string): Promise<PushSubscriptionInput>
  currentEndpoint(): Promise<string | null>
  /**
   * Drops the subscription for `endpoint`. `cancelled` is checked after every
   * await, immediately before the destructive call: a sign-out cleanup that
   * timed out must never unsubscribe a later account's subscription.
   */
  unsubscribe(endpoint: string, cancelled?: () => boolean): Promise<boolean>
}

/** Converts the VAPID public key to the Uint8Array PushManager expects. */
export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4)
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/")
  const raw = atob(base64)
  const output = new Uint8Array(new ArrayBuffer(raw.length))
  for (let index = 0; index < raw.length; index += 1) output[index] = raw.charCodeAt(index)
  return output
}

/** No feature detection side effects: this never prompts or subscribes. */
export function browserPushEnv(): PushBrowser {
  return {
    supported() {
      return (
        typeof window !== "undefined" &&
        window.isSecureContext &&
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        typeof Notification !== "undefined" &&
        typeof Notification.requestPermission === "function"
      )
    },
    permission() {
      return typeof Notification === "undefined" ? "denied" : Notification.permission
    },
    async requestPermission() {
      return await Notification.requestPermission()
    },
    async subscribe(publicKey) {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      })
      const value = subscription.toJSON()
      if (!value.endpoint || !value.keys?.p256dh || !value.keys.auth) {
        throw new Error("The browser returned an incomplete push subscription")
      }
      return {
        endpoint: value.endpoint,
        keys: { p256dh: value.keys.p256dh, auth: value.keys.auth },
      }
    },
    async currentEndpoint() {
      const registration = await navigator.serviceWorker.ready
      const subscription = await registration.pushManager.getSubscription()
      return subscription?.endpoint ?? null
    },
    async unsubscribe(endpoint, cancelled = () => false) {
      const registration = await navigator.serviceWorker.ready
      if (cancelled()) return false
      const subscription = await registration.pushManager.getSubscription()
      if (cancelled() || !subscription || subscription.endpoint !== endpoint) return false
      return await subscription.unsubscribe()
    },
  }
}

/** Read-only load state; callers must not infer a granted permission from it. */
export interface PushLoadState {
  supported: boolean
  permission: NotificationPermission
  publicKey: string
  preferences: PushPreferences | null
}

export async function loadPushState(client: PushApi, browser: PushBrowser): Promise<PushLoadState> {
  const supported = browser.supported()
  const [key, preferences] = await Promise.all([
    client.vapidPublicKey().catch(() => ({ publicKey: "" })),
    client.pushPreferences().catch(() => null),
  ])
  return {
    supported,
    permission: supported ? browser.permission() : "denied",
    publicKey: key.publicKey,
    preferences,
  }
}

/**
 * Best effort on sign-out (#190): drop this browser's subscription from the
 * server and the browser, so the next person at this device stops receiving
 * the signed-out account's notifications. Runs before the cookie is cleared,
 * because the server delete is authenticated. Never blocks the sign-out.
 */
export const PUSH_CLEANUP_TIMEOUT_MS = 2_000

export async function clearPushSubscription(
  client: PushApi = pushApi,
  browser: PushBrowser = browserPushEnv(),
  timeoutMs: number = PUSH_CLEANUP_TIMEOUT_MS,
): Promise<void> {
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  // `navigator.serviceWorker.ready` never settles when no worker becomes
  // active, so the cleanup gets a deadline instead of holding sign-out open.
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      expired = true
      resolve()
    }, timeoutMs)
  })
  try {
    if (!browser.supported()) return
    const cleanup = (async () => {
      const endpoint = await browser.currentEndpoint()
      // The deadline may have passed while the worker was pending. Stop
      // before any destructive call: a late cleanup would otherwise
      // unsubscribe the account that signed in in the meantime.
      if (!endpoint || expired) return
      await client.unsubscribePush(endpoint).catch(() => undefined)
      if (expired) return
      await browser.unsubscribe(endpoint, () => expired)
    })()
    await Promise.race([cleanup, deadline])
  } catch {
    // A browser without an active worker or a failing push service must not
    // keep the user signed in.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
