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
    press,
    release: vi.fn(),
    toggle: vi.fn(),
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
  it("registers once and routes bridge actions through the current controller", () => {
    const firstPress = vi.fn()
    const firstStop = vi.fn()
    const nextPress = vi.fn()
    const nextStop = vi.fn()
    const first = controller("idle", firstPress, firstStop)
    const next = controller("recording", nextPress, nextStop)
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
    expect(firstStop).not.toHaveBeenCalled()
    expect(nextPress).toHaveBeenCalledOnce()
    expect(nextStop).toHaveBeenCalledOnce()
  })
})
