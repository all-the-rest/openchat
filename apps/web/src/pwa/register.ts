/**
 * Service-worker registration and update signalling.
 *
 * Registration happens only in production builds (dev uses Vite's dev server
 * with no worker). A new deployment installs a new worker with a new version;
 * it waits rather than taking over. The app surfaces that wait as an explicit
 * notice and only reloads when the user asks for it.
 */
import { getStreamActive, subscribeStreamActive } from "./stream-signal.ts"

const SKIP_WAITING = "SKIP_WAITING"
const ACTIVATION_WAIT_MS = 15_000
let activationPending = false

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // A failed registration leaves the app fully usable online.
    })
  })
}

/** Reports the waiting (new) worker whenever it appears, including on mount. */
export function subscribeWaiting(listener: (worker: ServiceWorker | null) => void): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    listener(null)
    return () => {}
  }

  const container = navigator.serviceWorker
  let disposed = false
  let registration: ServiceWorkerRegistration | null = null
  let watched: ServiceWorker | null = null
  const publish = (): void => {
    if (!disposed) listener(registration?.waiting ?? null)
  }
  const onState = (): void => publish()
  const onUpdateFound = (): void => {
    const current = registration?.installing ?? registration?.waiting ?? null
    if (watched !== current) {
      watched?.removeEventListener("statechange", onState)
      watched = current
      watched?.addEventListener("statechange", onState)
    }
    publish()
  }

  container.addEventListener("controllerchange", onUpdateFound)
  void container.ready
    .then((ready) => {
      if (disposed) return
      registration = ready
      ready.addEventListener("updatefound", onUpdateFound)
      onUpdateFound()
    })
    .catch(() => publish())

  return () => {
    disposed = true
    container.removeEventListener("controllerchange", onUpdateFound)
    registration?.removeEventListener("updatefound", onUpdateFound)
    watched?.removeEventListener("statechange", onState)
  }
}

/**
 * Explicit, user-triggered activation. Wait for the selected worker to take
 * control before reloading. A turn may start in the intervening time; honor
 * its local guard as well. This does not trigger a reload in other tabs.
 */
export function requestReload(worker: ServiceWorker): (() => void) | undefined {
  if (activationPending || getStreamActive() || worker.state === "redundant") return
  const container = navigator.serviceWorker
  let disposed = false
  let unsubscribe = () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const cleanup = (): void => {
    if (disposed) return
    disposed = true
    activationPending = false
    clearTimeout(timer)
    container.removeEventListener("controllerchange", reconsider)
    worker.removeEventListener("statechange", reconsider)
    unsubscribe()
  }
  const reconsider = (): void => {
    if (disposed) return
    if (worker.state === "redundant") {
      cleanup()
    } else if (container.controller === worker && !getStreamActive()) {
      cleanup()
      window.location.reload()
    }
  }

  activationPending = true
  container.addEventListener("controllerchange", reconsider)
  worker.addEventListener("statechange", reconsider)
  unsubscribe = subscribeStreamActive(reconsider)
  // Failed/nonresponsive activation must not permanently swallow later clicks.
  // Once controlled, keep waiting for a possible active local turn instead.
  timer = setTimeout(() => {
    if (container.controller !== worker) cleanup()
  }, ACTIVATION_WAIT_MS)
  try {
    if (container.controller !== worker) worker.postMessage({ type: SKIP_WAITING })
    reconsider()
  } catch {
    cleanup()
    return
  }
  // The user's Later action can cancel the pending page reload, not undo the
  // activation already requested from the worker.
  return cleanup
}
