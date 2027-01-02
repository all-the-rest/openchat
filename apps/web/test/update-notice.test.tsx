import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { UpdateNotice } from "../src/components/UpdateNotice"
import { I18nProvider } from "../src/i18n/provider"
import { beginPendingSubmission, getStreamActive, setStreamActive } from "../src/pwa/stream-guard"
import { requestReload } from "../src/pwa/register"

const worker = {} as ServiceWorker

function renderNotice() {
  let publish: ((value: ServiceWorker | null) => void) | undefined
  const reload = vi.fn()
  const subscribe = (listener: (value: ServiceWorker | null) => void) => {
    publish = listener
    return () => {
      publish = undefined
    }
  }
  const view = render(
    <I18nProvider initialLocale="en">
      <UpdateNotice subscribe={subscribe} reload={reload} />
    </I18nProvider>,
  )
  const announce = (value: ServiceWorker | null) => {
    act(() => publish?.(value))
  }
  return { ...view, announce, reload }
}

afterEach(() => {
  act(() => setStreamActive(false))
})

describe("update notice", () => {
  it("stays hidden until a new worker is actually waiting", () => {
    const { announce } = renderNotice()
    expect(screen.queryByTestId("update-notice")).toBeNull()

    announce(null)
    expect(screen.queryByTestId("update-notice")).toBeNull()
  })

  it("shows the notice on a new version but never reloads by itself", () => {
    const { announce, reload } = renderNotice()
    announce(worker)

    expect(screen.getByTestId("update-notice")).toHaveTextContent("A new version is available")
    expect(screen.getByTestId("update-reload")).toBeEnabled()
    expect(reload).not.toHaveBeenCalled()
  })

  it("reloads only on an explicit button press", async () => {
    const user = userEvent.setup()
    const { announce, reload } = renderNotice()
    announce(worker)

    await user.click(screen.getByTestId("update-reload"))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledWith(worker, expect.any(Function))
  })

  it("can be dismissed until another version arrives", async () => {
    const user = userEvent.setup()
    const { announce } = renderNotice()
    announce(worker)

    await user.click(screen.getByTestId("update-dismiss"))
    expect(screen.queryByTestId("update-notice")).toBeNull()

    announce({} as ServiceWorker)
    expect(screen.getByTestId("update-notice")).toBeInTheDocument()
  })

  it("Later cancels an explicitly requested pending page reload", async () => {
    const user = userEvent.setup()
    const { announce, reload } = renderNotice()
    const cancel = vi.fn()
    reload.mockReturnValue(cancel)
    announce(worker)
    await user.click(screen.getByTestId("update-reload"))
    expect(reload).toHaveBeenCalledWith(worker, expect.any(Function))
    await user.click(screen.getByTestId("update-dismiss"))
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId("update-notice")).toBeNull()
  })

  it("keeps Later available for the selected controller during a deferred reload", async () => {
    const user = userEvent.setup()
    const { announce, reload } = renderNotice()
    const chosen = Object.assign(new EventTarget(), { state: "installed", postMessage: vi.fn() }) as unknown as ServiceWorker
    const next = {} as ServiceWorker
    const container = Object.assign(new EventTarget(), { controller: null as ServiceWorker | null })
    const descriptor = Object.getOwnPropertyDescriptor(navigator, "serviceWorker")
    Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true })
    const reloadPage = vi.fn()
    reload.mockImplementation((selected: ServiceWorker, settled: () => void) =>
      requestReload(selected, reloadPage, settled))
    try {
      announce(chosen)
      await user.click(screen.getByTestId("update-reload"))
      expect(chosen.postMessage).toHaveBeenCalledTimes(1)
      act(() => {
        setStreamActive(true)
        container.controller = chosen
        container.dispatchEvent(new Event("controllerchange"))
      })
      announce(null)
      expect(screen.getByTestId("update-dismiss")).toBeVisible()
      expect(screen.getByTestId("update-reload")).toBeDisabled()
      expect(reloadPage).not.toHaveBeenCalled()
      announce(next)
      await user.click(screen.getByTestId("update-dismiss"))
      // The new offer is independent of the selected pending reload.
      expect(screen.getByTestId("update-notice")).toBeVisible()
      act(() => setStreamActive(false))
      expect(reloadPage).not.toHaveBeenCalled()
      expect(screen.getByTestId("update-reload")).toBeEnabled()
    } finally {
      if (descriptor) Object.defineProperty(navigator, "serviceWorker", descriptor)
      else Reflect.deleteProperty(navigator, "serviceWorker")
    }
  })

  it("withholds the reload for overlapping unresolved submissions before streaming state", () => {
    const { announce } = renderNotice()
    announce(worker)
    let releaseFirst!: () => void
    let releaseSecond!: () => void
    act(() => { releaseFirst = beginPendingSubmission(); releaseSecond = beginPendingSubmission() })
    try {
      expect(screen.getByTestId("update-reload")).toBeDisabled()
      expect(requestReload(worker)).toBeUndefined()
      act(() => { releaseFirst(); releaseFirst(); setStreamActive(false) })
      expect(getStreamActive()).toBe(true)
      expect(screen.getByTestId("update-reload")).toBeDisabled()
      act(() => { setStreamActive(true); releaseSecond() })
      expect(screen.getByTestId("update-reload")).toBeDisabled()
      act(() => setStreamActive(false))
      expect(screen.getByTestId("update-reload")).toBeEnabled()
    } finally { act(() => { releaseFirst(); releaseSecond() }) }
  })

  it("withholds the reload while an answer is streaming", () => {
    act(() => setStreamActive(true))
    const { announce } = renderNotice()
    announce(worker)

    expect(screen.getByTestId("update-reload")).toBeDisabled()
    expect(screen.getByTestId("update-notice")).toHaveTextContent(
      "Wait for the current answer to finish before reloading.",
    )

    act(() => setStreamActive(false))
    expect(screen.getByTestId("update-reload")).toBeEnabled()
  })
})
