/**
 * Native (non-React) PWA update notice and explicit activation guard.
 *
 * Restores the exact `UpdateNotice` + `stream-guard` contract for the Rune
 * boot path: subscribe to a waiting service worker, show the localized notice
 * only while one is waiting, withhold activation while an answer is streaming,
 * and reload only on an explicit button press (dismissible until the next
 * worker arrives).
 *
 * Rune owns the full-window canvas and mounts its own polite + assertive live
 * regions (`bridge.js::createLiveRegion`), plus route-scoped status announcers.
 * This host strip therefore declares no `role="status"` and no `aria-live` —
 * no competing live region and no duplicate announcement. Its text is visible
 * DOM content with real buttons; the guard state comes from Rust via
 * `openchatSetStreamActive` → `bridgeHost.setStreamActive`, not from polling.
 */
import { isLocale, resolveLocale, translate, type Locale } from "../i18n"
import { requestReload, subscribeWaiting } from "./register"
import { getStreamActive, setStreamActive, subscribeStreamActive } from "./stream-signal"

export const STREAM_HINT_ID = "update-streaming-hint"

const HOST_KEY = Symbol.for("openchat.rune.bridge.host")

interface BridgeHostSink {
  setStreamActive?: (active: boolean) => void
}

interface BannerView {
  el: HTMLElement
  title: HTMLElement
  hint: HTMLElement
  streamingHint: HTMLElement
  reload: HTMLButtonElement
  dismiss: HTMLButtonElement
}

export interface NativePwaHooks {
  /** Injectable for tests; defaults to the real waiting-worker subscription. */
  subscribe?: typeof subscribeWaiting
  /** Injectable for tests; defaults to the explicit `SKIP_WAITING` + reload. */
  reload?: typeof requestReload
  /** Where the notice strip is appended; defaults to `document.body`. */
  root?: HTMLElement
  /** Overrides locale resolution (otherwise `html[lang]` → `resolveLocale()`). */
  locale?: () => Locale
}

let installed: (() => void) | null = null

/** Sink for the Rust stream-state signal; also callable directly in tests. */
export function setNativeStreamActive(active: boolean): void {
  setStreamActive(active === true)
}

/**
 * Installs the waiting-worker notice and bridges the Rust stream signal.
 * Call once from `boot.ts` after `installRuneBridgeHost()` and
 * `registerServiceWorker()`, before `glue.default()` / `glue.mountOpenchatApp()`.
 * Returns a teardown that removes the strip and detaches the host sink.
 */
export function installNativePwa(hooks: NativePwaHooks = {}): () => void {
  installed?.()
  const subscribe = hooks.subscribe ?? subscribeWaiting
  const reload = hooks.reload ?? requestReload
  const root = hooks.root ?? document.body
  const readLocale = (): Locale => {
    if (hooks.locale) return hooks.locale()
    const lang = document.documentElement.lang
    return isLocale(lang) ? lang : resolveLocale()
  }

  let worker: ServiceWorker | null = null
  let shownWorker: ServiceWorker | null = null
  let dismissed = false
  let disposed = false
  let cancelUpdate: (() => void) | undefined
  let banner: BannerView | null = null

  const createBanner = (): BannerView => {
    const el = document.createElement("div")
    el.setAttribute("data-testid", "update-notice")
    el.className =
      "fixed inset-x-0 top-0 z-50 flex shrink-0 flex-wrap items-center gap-2 border-b border-accent/40 bg-accent/10 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] py-2 text-sm text-base-content"

    const copy = document.createElement("div")
    copy.className = "relative min-w-0 basis-full sm:basis-auto sm:flex-1"
    const title = document.createElement("p")
    title.className = "font-medium"
    const hint = document.createElement("p")
    hint.className = "text-xs opacity-90"
    const streamingHint = document.createElement("p")
    streamingHint.id = STREAM_HINT_ID
    streamingHint.className = "text-xs opacity-90"
    copy.append(title, hint, streamingHint)

    const reloadButton = document.createElement("button")
    reloadButton.type = "button"
    reloadButton.dataset.testid = "update-reload"
    reloadButton.className = "btn btn-primary btn-xs shrink-0 pointer-coarse:min-h-11"
    reloadButton.addEventListener("click", () => {
      // Explicit activation guard at click time, not only the `disabled` flag:
      // never post SKIP_WAITING while an answer is still streaming.
      const current = worker
      if (!current || dismissed || getStreamActive()) return
      const cancel = reload(current)
      if (cancel) cancelUpdate = cancel
    })

    const dismissButton = document.createElement("button")
    dismissButton.type = "button"
    dismissButton.dataset.testid = "update-dismiss"
    dismissButton.className = "btn btn-ghost btn-xs shrink-0 pointer-coarse:min-h-11"
    dismissButton.addEventListener("click", () => {
      cancelUpdate?.()
      cancelUpdate = undefined
      dismissed = true
      render()
    })

    el.append(copy, reloadButton, dismissButton)
    root.append(el)
    return { el, title, hint, streamingHint, reload: reloadButton, dismiss: dismissButton }
  }

  const render = (): void => {
    if (disposed) return
    if (!worker || dismissed) {
      banner?.el.remove()
      banner = null
      return
    }
    const view = banner ?? (banner = createBanner())
    const locale = readLocale()
    const streaming = getStreamActive()
    view.title.textContent = translate(locale, "update.title")
    view.hint.textContent = translate(locale, "update.hint")
    view.reload.textContent = translate(locale, "update.reload")
    view.dismiss.textContent = translate(locale, "update.dismiss")
    view.streamingHint.textContent = streaming ? translate(locale, "update.streamingHint") : ""
    view.streamingHint.hidden = !streaming
    view.reload.disabled = streaming
    if (streaming) view.reload.setAttribute("aria-describedby", STREAM_HINT_ID)
    else view.reload.removeAttribute("aria-describedby")
  }

  const unsubscribeWaiting = subscribe((next) => {
    worker = next
    if (next !== shownWorker) {
      shownWorker = next
      dismissed = false
    }
    render()
  })
  const unsubscribeStream = subscribeStreamActive(render)
  const observer =
    typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(render)
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] })

  const host = (globalThis as unknown as Record<symbol, BridgeHostSink>)[HOST_KEY]
  if (host && typeof host === "object") host.setStreamActive = setNativeStreamActive
  render()

  const teardown = (): void => {
    disposed = true
    cancelUpdate?.()
    cancelUpdate = undefined
    unsubscribeWaiting()
    unsubscribeStream()
    observer?.disconnect()
    banner?.el.remove()
    banner = null
    if (host && host.setStreamActive === setNativeStreamActive) delete host.setStreamActive
    if (installed === teardown) installed = null
  }
  installed = teardown
  return teardown
}
