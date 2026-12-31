import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { DictationFeedback } from "../src/dictation/DictationFeedback"
import type { DictationController } from "../src/dictation/dictation-controller"
import { I18nProvider } from "../src/i18n/provider"

/**
 * Issue #201: an interrupted model download continues from stored bytes, and
 * the progress line says so instead of looking like a fresh transfer.
 */

function stub(overrides: Partial<DictationController>): DictationController {
  return {
    enabled: true,
    path: "local",
    localAvailable: true,
    serverAvailable: false,
    consentPending: false,
    progress: null,
    status: "idle",
    elapsedMs: 0,
    level: 0,
    error: null,
    notice: null,
    press() {},
    release() {},
    toggle() {},
    stop() {},
    cancel() {},
    retry() {},
    dismiss() {},
    chooseLocal() {},
    chooseServer() {},
    decline() {},
    forgetModel: async () => {},
    ...overrides,
  }
}

function renderProgress(progress: DictationController["progress"]) {
  render(
    <I18nProvider initialLocale="en">
      <DictationFeedback dictation={stub({ progress })} />
    </I18nProvider>,
  )
  return screen.getByTestId("dictation-progress")
}

describe("dictation download progress", () => {
  it("announces a continued transfer", () => {
    expect(renderProgress({ loaded: 1024, total: 2048, resumed: true })).toHaveTextContent(
      "Resuming speech model download: 1 KB of 2 KB",
    )
  })

  it("keeps the plain line for a fresh transfer", () => {
    expect(renderProgress({ loaded: 1024, total: 2048 })).toHaveTextContent(
      "Downloading speech model: 1 KB of 2 KB",
    )
  })
})
