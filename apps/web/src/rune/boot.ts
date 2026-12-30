import { resolveLocale, translate } from "../i18n"
import { installNativePwa } from "../pwa/native"
import { registerServiceWorker } from "../pwa/register"
import { scopedStorage } from "../storage/scope"
import { installRuneBridgeHost } from "./bridge-host"

export const THEME_STORAGE_KEY = "openchat.theme"

interface Runtime {
  default(): Promise<unknown>
  mountOpenchatApp(): void
}

function load(): Promise<Runtime> {
  const url = `${import.meta.env.OPENCHAT_RUNE_DIR}/app.js`
  // Even with @vite-ignore, dev adds ?import to root-relative URLs, bypassing public/.
  if (import.meta.env.DEV) return import(/* @vite-ignore */ new URL(url, location.origin).href)
  return import(/* @vite-ignore */ url)
}

function initialAppearance() {
  const html = document.documentElement
  const matches = (query: string) => window.matchMedia?.(query).matches
  try {
    const theme = scopedStorage.getItem(THEME_STORAGE_KEY)
    const light = theme === "light" || (theme !== "dark" && matches("(prefers-color-scheme: light)"))
    html.dataset.theme = light ? "openchat-light" : "openchat"
    html.style.colorScheme = light ? "light" : "dark"
    const motion = scopedStorage.getItem("openchat.motion")
    const reduced = motion === "reduce" ||
      (motion !== "no-preference" && matches("(prefers-reduced-motion: reduce)"))
    html.dataset.motion = reduced ? "reduced" : "full"
  } catch {
    // Blocked storage must not prevent the auth probe.
  }
}

// Rune moves its semantic focus proxy when a button opens a panel or
// disappears. The browser can still be on the old mirror button or body.
// Hand keyboard delivery back to the canvas, never away from an editor
// or a host overlay.
function syncButtonFocus() {
  new MutationObserver((changes) => {
    const canvas = changes.find(({ target }) => target instanceof HTMLCanvasElement)?.target
    if (!(canvas instanceof HTMLCanvasElement)) return
    const id = canvas.getAttribute("aria-activedescendant")
    if (!id || document.getElementById(id)?.getAttribute("role") !== "button") return
    const active = document.activeElement
    if (active === document.body || active?.matches('[data-rune-a11y] button[aria-expanded="true"]')) {
      canvas.focus({ preventScroll: true })
    }
  }).observe(document.body, { subtree: true, attributeFilter: ["aria-activedescendant"] })
}

// The document owns the full-window app, even across module re-evaluation.
// Never retry a partially initialized wasm instance in the same realm.
export async function bootNative(root: HTMLElement, runtime = load): Promise<void> {
  if (root.dataset.runeBoot) return
  root.dataset.runeBoot = "loading"
  let teardownPwa: (() => void) | undefined
  try {
    installRuneBridgeHost().authHint?.()
    const locale = resolveLocale()
    document.documentElement.lang = locale
    document.title = translate(locale, "app.loading")
    initialAppearance()
    registerServiceWorker()
    // Waiting-worker notice + the Rust stream-active sink, installed before
    // the wasm mount so no update or stream transition is missed (P1-1).
    teardownPwa = installNativePwa()
    const glue = await runtime()
    await glue.default()
    glue.mountOpenchatApp()
    syncButtonFocus()
    root.dataset.runeBoot = "mounted"
  } catch {
    teardownPwa?.()
    root.dataset.runeBoot = "failed"
    const locale = resolveLocale()
    document.documentElement.lang = locale
    const message = document.createElement("p")
    message.setAttribute("role", "alert")
    document.title = translate(locale, "auth.bootFailed")
    message.textContent = document.title
    const retry = document.createElement("button")
    retry.className = "btn btn-primary mt-4"
    retry.textContent = translate(locale, "auth.retry")
    retry.onclick = () => window.location.reload()
    root.className = "flex h-dvh flex-col items-center justify-center bg-app text-base-content"
    root.replaceChildren(message, retry)
  }
}
