import { act, render } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DictationButton } from "../src/dictation/DictationButton"
import type { DictationController } from "../src/dictation/useDictation"
import { I18nProvider } from "../src/i18n/provider"

const bridge = vi.hoisted(() => ({
  register: vi.fn(),
}))

vi.mock("../src/rune/bridge-host", () => ({
  registerRuneDictationAdapter: bridge.register,
}))

function controller(
  status: DictationController["status"],
  press: () => void,
  stop: () => void,
  release = vi.fn(),
  toggle = vi.fn(),
  start = vi.fn(),
): DictationController {
  return {
    enabled: true,
    path: "server",
    localAvailable: false,
    serverAvailable: true,
    consentPending: false,
    progress: null,
    status,
    elapsedMs: 0,
    level: 0,
    error: null,
    notice: null,
    start,
    press,
    release,
    toggle,
    stop,
    cancel: vi.fn(),
    retry: vi.fn(),
    dismiss: vi.fn(),
    chooseLocal: vi.fn(),
    chooseServer: vi.fn(),
    decline: vi.fn(),
    forgetModel: vi.fn(),
  }
}

describe("DictationButton Rune adapter", () => {
  it.each(["idle", "error", "recording", "requesting", "transcribing"] as const)(
    "delegates start to the controller while %s",
    (status) => {
      const press = vi.fn()
      const release = vi.fn()
      const toggle = vi.fn()
      const stop = vi.fn()
      const start = vi.fn()
      bridge.register.mockClear()

      render(
        <I18nProvider initialLocale="en">
          <DictationButton dictation={controller(status, press, stop, release, toggle, start)} />
        </I18nProvider>,
      )
      const adapter = bridge.register.mock.calls[0]?.[1] as {
        start: () => void
        stop: () => void
      }

      act(() => adapter.start())

      expect(start).toHaveBeenCalledOnce()
      expect(press).not.toHaveBeenCalled()
      expect(release).not.toHaveBeenCalled()
      expect(toggle).not.toHaveBeenCalled()
      expect(stop).not.toHaveBeenCalled()
    },
  )

  it("registers once and routes bridge actions through the current controller after rerender", () => {
    const firstPress = vi.fn()
    const firstStop = vi.fn()
    const firstRelease = vi.fn()
    const firstToggle = vi.fn()
    const firstStart = vi.fn()
    const nextPress = vi.fn()
    const nextStop = vi.fn()
    const nextRelease = vi.fn()
    const nextToggle = vi.fn()
    const nextStart = vi.fn()
    const first = controller("idle", firstPress, firstStop, firstRelease, firstToggle, firstStart)
    const next = controller("idle", nextPress, nextStop, nextRelease, nextToggle, nextStart)
    bridge.register.mockClear()

    const view = render(
      <I18nProvider initialLocale="en">
        <DictationButton dictation={first} />
      </I18nProvider>,
    )
    expect(bridge.register).toHaveBeenCalledTimes(1)
    const adapter = bridge.register.mock.calls[0]?.[1] as {
      start: () => void
      stop: () => void
    }

    view.rerender(
      <I18nProvider initialLocale="en">
        <DictationButton dictation={next} />
      </I18nProvider>,
    )
    expect(bridge.register).toHaveBeenCalledTimes(1)

    act(() => {
      adapter.start()
      adapter.stop()
    })
    expect(firstPress).not.toHaveBeenCalled()
    expect(firstRelease).not.toHaveBeenCalled()
    expect(firstStart).not.toHaveBeenCalled()
    expect(firstToggle).not.toHaveBeenCalled()
    expect(firstStop).not.toHaveBeenCalled()
    expect(nextPress).not.toHaveBeenCalled()
    expect(nextRelease).not.toHaveBeenCalled()
    expect(nextStart).toHaveBeenCalledOnce()
    expect(nextToggle).not.toHaveBeenCalled()
    expect(nextStop).toHaveBeenCalledOnce()
  })
})
