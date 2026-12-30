/**
 * Plain TypeScript adapters for the minimal Rune bridge.
 *
 * This module intentionally has no React dependency. React-owned services
 * register their action callbacks at their existing lifecycle boundaries;
 * scoped browser storage and the iframe DOM sink are installed here.
 */
import { browserPushEnv, pushApi } from "../push/client"
import { clearLastUser, readLastUser, writeLastUser } from "../auth/last-user"
import { clearGateReloadMarker, reloadForGate } from "../auth/header-mode"
import { migrateLegacyStorage, scopedStorage, setStorageScope } from "../storage/scope"
import { createDataExport, type DataExportIntent, type DataExportResult } from "./data-export"
import { isTrustedArtifactUrl, mountIframeSlot } from "./iframe-host"
import { createInviteService, type InviteOutcome } from "./invite"

const HOST_KEY = Symbol.for("openchat.rune.bridge.host")

export interface BridgeActionResult {
  supported: boolean
  accepted: boolean
}

export interface IframeMountRequest {
  url: string
  artifactId: string
  allowedOrigin: string
  slotId: string
  title: string
}

export interface RuneBridgeHost {
  authHint?(): void
  authScope?(user: string | undefined, admin: boolean, reload: boolean): void
  exportData(intent: DataExportIntent, locale: "en" | "de"): Promise<DataExportResult>
  /** JS-owned invite reveal: closed outcomes only, the credential never crosses. */
  inviteCreate(generation: number, locale: "en" | "de"): Promise<InviteOutcome>
  inviteCopy(generation: number): Promise<InviteOutcome>
  inviteDismiss(generation: number): Promise<InviteOutcome>
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">
  pushSubscribe?: () => Promise<BridgeActionResult> | BridgeActionResult
  pushEnv?: {
    state(): Promise<{ supported: boolean; permission: string }>
    requestPermission(): Promise<string>
    subscribe(publicKey: string): Promise<BridgeActionResult>
    unsubscribeCurrent(): Promise<BridgeActionResult>
  }
  dictationStart?: () => Promise<BridgeActionResult> | BridgeActionResult
  dictationStop?: () => Promise<BridgeActionResult> | BridgeActionResult
  mountIframe?: (request: IframeMountRequest) => void
  registerViewerSlot?: (slot: HTMLElement) => () => void
  trustedViewerUrl?: typeof isTrustedArtifactUrl
  /** Registered by the existing React-owned service controllers. */
  pushAction?: () => Promise<void> | void
  dictationStartAction?: () => Promise<void> | void
  dictationStopAction?: () => Promise<void> | void
  /** Shell-wide answer-in-progress signal pushed from Rust to the native PWA guard. */
  setStreamActive?: (active: boolean) => void
}

type BridgeRoot = Record<symbol, unknown>
const iframeSlots = new WeakMap<RuneBridgeHost, Map<string, HTMLElement>>()

function hostAt(root: object): RuneBridgeHost | null {
  const host = (root as unknown as BridgeRoot)[HOST_KEY]
  return host && typeof host === "object" ? (host as RuneBridgeHost) : null
}

/** Generation 0 is valid; the service assumes a safe integer >= 0. */
function validInviteGeneration(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

async function action(
  callback: (() => Promise<void> | void) | undefined,
): Promise<BridgeActionResult> {
  if (!callback) return { supported: false, accepted: false }
  try {
    await callback()
    return { supported: true, accepted: true }
  } catch {
    return { supported: true, accepted: false }
  }
}

// Subscription keys and endpoints never cross the Rune boundary.
function pushEnvironment(): NonNullable<RuneBridgeHost["pushEnv"]> {
  const env = browserPushEnv()
  function supported() {
    try {
      return env.supported()
    } catch {
      return false
    }
  }
  return {
    async state() {
      try {
        if (supported()) return { supported: true, permission: env.permission() }
      } catch {
        // A blocked permission API is equivalent to an unavailable browser.
      }
      return { supported: false, permission: "denied" }
    },
    async requestPermission() {
      // Exceptions propagate: a failed request (including lost capability)
      // is an update failure with Retry (React rememberFailure), never a
      // permission denial.
      if (!supported()) throw new Error("push unsupported")
      return env.requestPermission()
    },
    subscribe(publicKey) {
      if (!supported()) return action(undefined)
      return action(async () => {
        await pushApi.subscribePush(await env.subscribe(publicKey))
      })
    },
    unsubscribeCurrent() {
      if (!supported()) return action(undefined)
      return action(async () => {
        const endpoint = await env.currentEndpoint()
        if (!endpoint) return
        await env.unsubscribe(endpoint)
        await pushApi.unsubscribePush(endpoint)
      })
    },
  }
}

/** Installs a host on the page global; pass a test root when exercising it. */
export function installRuneBridgeHost(
  root: object = globalThis,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = scopedStorage,
): RuneBridgeHost {
  const slots = new Map<string, HTMLElement>()
  const runExport = createDataExport()
  // One invite service per installed host; its closure is the only place the
  // revealed credential lives, and it outlives any Rune route.
  const invites = createInviteService()
  const host: RuneBridgeHost = {
    async exportData(intent, locale) {
      if (locale !== "en" && locale !== "de") return "error"
      return runExport(intent, locale)
    },
    async inviteCreate(generation, locale) {
      if (!validInviteGeneration(generation)) return "create-failed"
      if (locale !== "en" && locale !== "de") return "create-failed"
      try {
        return await invites.handle({ action: "create", generation, locale })
      } catch {
        return "create-failed"
      }
    },
    async inviteCopy(generation) {
      if (!validInviteGeneration(generation)) return "copy-failed"
      try {
        return await invites.handle({ action: "copy", generation })
      } catch {
        return "copy-failed"
      }
    },
    async inviteDismiss(generation) {
      if (!validInviteGeneration(generation)) return "no-invite"
      try {
        return await invites.handle({ action: "dismiss", generation })
      } catch {
        return "no-invite"
      }
    },
    storage,
    authHint: () => setStorageScope(readLastUser()),
    authScope(user, admin, reload) {
      setStorageScope(user ?? null)
      if (user) {
        clearGateReloadMarker()
        writeLastUser(user)
        if (admin) migrateLegacyStorage()
      } else {
        clearLastUser()
        if (reload) reloadForGate()
      }
    },
    pushEnv: pushEnvironment(),
    pushSubscribe: () => action(host.pushAction),
    dictationStart: () => action(host.dictationStartAction),
    dictationStop: () => action(host.dictationStopAction),
    registerViewerSlot: (slot) => registerRuneIframeSlot(root, "artifact-viewer", slot),
    trustedViewerUrl: isTrustedArtifactUrl,
    mountIframe: (request) => {
      const slot = slots.get(request.slotId)
      if (!slot) throw new TypeError("Iframe slot unavailable")
      mountIframeSlot(slot, request.url, request.artifactId, request.allowedOrigin, {
        title: request.title,
      })
    },
  }
  iframeSlots.set(host, slots)
  ;(root as unknown as BridgeRoot)[HOST_KEY] = host
  return host
}

/** Registers the existing React-owned push action without moving its BFF calls. */
export function registerRunePushAdapter(
  root: object,
  callback: () => Promise<void> | void,
): () => void {
  const host = hostAt(root)
  // React-only test and preview mounts can exist without the optional Rune
  // bridge. Their push control remains owned by React; no bridge action is
  // available until the composition root installs a host.
  if (!host) return () => undefined
  host.pushAction = callback
  return () => {
    if (host.pushAction === callback) host.pushAction = undefined
  }
}

/** Registers current dictation controller actions from the React shell. */
export function registerRuneDictationAdapter(
  root: object,
  adapter: { start: () => Promise<void> | void; stop: () => Promise<void> | void },
): () => void {
  const host = hostAt(root)
  // See registerRunePushAdapter: absence of a Rune host must not break the
  // existing React dictation control or non-Rune test mounts.
  if (!host) return () => undefined
  host.dictationStartAction = adapter.start
  host.dictationStopAction = adapter.stop
  return () => {
    if (host.dictationStartAction === adapter.start) host.dictationStartAction = undefined
    if (host.dictationStopAction === adapter.stop) host.dictationStopAction = undefined
  }
}

/** Registers the DOM slot; mountIframeSlot repeats the Rust signed-URL gate at src assignment. */
export function registerRuneIframeSlot(
  root: object,
  id: string,
  slot: HTMLElement,
): () => void {
  if (!id) throw new TypeError("Iframe slot id is required")
  const host = hostAt(root)
  const slots = host ? iframeSlots.get(host) : undefined
  if (!host || !slots) throw new Error("Rune bridge host is not installed")
  if (slots.has(id) && slots.get(id) !== slot) {
    throw new Error("Iframe slot id is already registered")
  }
  slots.set(id, slot)
  return () => {
    if (slots.get(id) === slot) slots.delete(id)
  }
}
