import { afterEach, describe, expect, it, vi } from "vitest"
import { translate } from "../src/i18n"
import { installNativePwa, setNativeStreamActive, STREAM_HINT_ID } from "../src/pwa/native"
import { installRuneBridgeHost } from "../src/rune/bridge-host"

const worker = {} as ServiceWorker
const HOST_KEY = Symbol.for("openchat.rune.bridge.host")

interface Harness {
  publish: (value: ServiceWorker | null) => void
  reload: ReturnType<typeof vi.fn>
  teardown: () => void
  notice: () => HTMLElement | null
}

function mount(locale: "en" | "de" = "en"): Harness {
  const root = document.createElement("div")
  document.body.append(root)
  let publish: ((value: ServiceWorker | null) => void) | undefined
  const reload = vi.fn()
  const teardown = installNativePwa({
    root,
    locale: () => locale,
    subscribe: (listener) => {
      publish = listener
      return () => {
        publish = undefined
      }
    },
    reload,
  })
  return {
    publish: (value) => publish?.(value),
    reload,
    teardown: () => {
      teardown()
      root.remove()
    },
    notice: () => root.querySelector('[data-testid="update-notice"]'),
  }
}

function button(notice: Element, testId: string): HTMLButtonElement {
  const found = notice.querySelector(`[data-testid="${testId}"]`)
  if (!(found instanceof HTMLButtonElement)) throw new Error(`Missing button ${testId}`)
  return found
}

const mounted: Harness[] = []
function track(harness: Harness): Harness {
  mounted.push(harness)
  return harness
}

afterEach(() => {
  for (const harness of mounted.splice(0)) harness.teardown()
  setNativeStreamActive(false)
  document.documentElement.lang = "en"
  delete (globalThis as unknown as Record<symbol, unknown>)[HOST_KEY]
})

describe("installNativePwa", () => {
  it("stays absent without a waiting worker and adds no competing live region", () => {
    const h = track(mount())
    h.publish(null)
    expect(h.notice()).toBeNull()

    h.publish(worker)
    const notice = h.notice()!
    expect(notice).toBeVisible()
    expect(notice.getAttribute("role")).toBeNull()
    expect(notice.getAttribute("aria-live")).toBeNull()
    expect(notice.querySelector('[role="status"], [aria-live]')).toBeNull()
    expect(notice).toHaveTextContent(translate("en", "update.title"))
    expect(notice).toHaveTextContent(translate("en", "update.hint"))
    expect(button(notice, "update-reload").textContent).toBe(translate("en", "update.reload"))
    expect(button(notice, "update-dismiss").textContent).toBe(translate("en", "update.dismiss"))
    expect(h.reload).not.toHaveBeenCalled()
  })

  it("activates only on an explicit button press and can be dismissed until another worker", () => {
    const h = track(mount("de"))
    h.publish(worker)
    const notice = h.notice()!
    expect(notice).toHaveTextContent(translate("de", "update.title"))
    expect(button(notice, "update-reload").textContent).toBe(translate("de", "update.reload"))
    expect(button(notice, "update-dismiss").textContent).toBe(translate("de", "update.dismiss"))
    expect(button(notice, "update-reload")).toBeEnabled()

    button(notice, "update-reload").click()
    expect(h.reload).toHaveBeenCalledTimes(1)
    expect(h.reload).toHaveBeenCalledWith(worker)

    button(notice, "update-dismiss").click()
    expect(h.notice()).toBeNull()
    h.publish(worker)
    expect(h.notice()).toBeNull()
    h.publish({} as ServiceWorker)
    expect(h.notice()).not.toBeNull()
  })

  it("withholds activation while an answer is streaming and clears on settle", () => {
    const h = track(mount())
    setNativeStreamActive(true)
    h.publish(worker)
    const notice = h.notice()!
    const reload = button(notice, "update-reload")
    const hint = notice.querySelector(`#${STREAM_HINT_ID}`)

    expect(reload).toBeDisabled()
    expect(reload.getAttribute("aria-describedby")).toBe(STREAM_HINT_ID)
    expect(hint?.textContent).toBe(translate("en", "update.streamingHint"))
    reload.click()
    expect(h.reload).not.toHaveBeenCalled()

    setNativeStreamActive(false)
    expect(reload).toBeEnabled()
    expect(reload.hasAttribute("aria-describedby")).toBe(false)
    expect(hint?.hasAttribute("hidden")).toBe(true)
    reload.click()
    expect(h.reload).toHaveBeenCalledWith(worker)
  })

  it("Later cancels a pending explicit page reload, including on teardown", () => {
    const h = track(mount())
    const cancel = vi.fn()
    h.reload.mockReturnValue(cancel)
    h.publish(worker)
    button(h.notice()!, "update-reload").click()
    button(h.notice()!, "update-dismiss").click()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(h.notice()).toBeNull()

    h.publish({} as ServiceWorker)
    button(h.notice()!, "update-reload").click()
    h.teardown()
    expect(cancel).toHaveBeenCalledTimes(2)
  })

  it("wires the Rust bridge host signal and detaches it on teardown", () => {
    const host = installRuneBridgeHost()
    const h = track(mount())
    expect(host.setStreamActive).toBe(setNativeStreamActive)
    h.publish(worker)
    host.setStreamActive?.(true)
    expect(button(h.notice()!, "update-reload")).toBeDisabled()
    host.setStreamActive?.(false)
    expect(button(h.notice()!, "update-reload")).toBeEnabled()

    h.teardown()
    expect(host.setStreamActive).toBeUndefined()
  })
})
