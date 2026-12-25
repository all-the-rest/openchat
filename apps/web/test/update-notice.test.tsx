import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { UpdateNotice, updateNoticeSeat } from "../src/components/UpdateNotice"
import { I18nProvider } from "../src/i18n/provider"
import { setStreamActive } from "../src/pwa/stream-guard"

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

describe("updateNoticeSeat", () => {
  it("sizes the seat from the wrapped line counts of the localized strings", () => {
    // en: title 28 chars = 1 line, hint 51 chars = 2 lines at 48 columns.
    expect(
      updateNoticeSeat(
        "A new version is available",
        "Reload when you are ready. Nothing changes until you do.",
        null,
        false,
      ),
    ).toBe(64)
    // de while streaming: title 31 = 1 line, hint 57 = 2 lines,
    // streaming hint 70 = 2 lines -> 20 + 32 + 34 + 2 + 4 + 2 + 4 = 98.
    expect(
      updateNoticeSeat(
        "Eine neue Version ist verfügbar",
        "Lade neu, wenn du bereit bist. Vorher ändert sich nichts.",
        "Warte, bis die aktuelle Antwort abgeschlossen ist, bevor du neu lädst.",
        false,
      ),
    ).toBe(98)
    // Short copy keeps the fine/coarse floors.
    expect(updateNoticeSeat("Update", "Short.", null, false)).toBe(48)
    expect(updateNoticeSeat("Update", "Short.", null, true)).toBe(56)
  })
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
    expect(reload).toHaveBeenCalledWith(worker)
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
