import type { Companion } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionOnboarding } from "../src/companion/CompanionOnboarding"
import { I18nProvider } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

const harness = vi.hoisted(() => ({
  create: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
}))

vi.mock("../src/companion/useCompanions", () => ({
  useCompanions: () => ({ create: harness.create }),
}))

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: harness.listPets, petSheetUrl: harness.petSheetUrl },
}))

function companion(id: string, name: string): Companion {
  return {
    id,
    agentID: "general",
    sessionID: `ses_${id}`,
    displayName: name,
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }
}

function renderOnboarding(appsAvailable = false, onClose = vi.fn()) {
  render(
    <I18nProvider initialLocale="en">
      <MotionProvider>
        <MemoryRouter initialEntries={["/"]}>
          <CompanionOnboarding appsAvailable={appsAvailable} onClose={onClose} />
          <Routes>
            <Route path="/agent/:companionId" element={<p data-testid="agent-route">agent</p>} />
            <Route path="/apps" element={<p data-testid="apps-route">apps</p>} />
          </Routes>
        </MemoryRouter>
      </MotionProvider>
    </I18nProvider>,
  )
  return onClose
}

beforeEach(() => {
  harness.create.mockReset()
  harness.listPets.mockReset().mockResolvedValue([])
})

describe("companion onboarding", () => {
  it("walks intro, name, apps and finish and keeps the default name", async () => {
    const user = userEvent.setup()
    harness.create.mockResolvedValue(companion("c1", "Companion"))
    renderOnboarding(true)

    expect(screen.getByTestId("companion-onboarding-intro")).toBeVisible()
    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.getByTestId("companion-onboarding-name")).toBeVisible()

    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.getByTestId("companion-onboarding-apps")).toBeVisible()

    await user.click(screen.getByTestId("companion-onboarding-next"))
    expect(screen.getByTestId("companion-onboarding-finish")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-summary")).toHaveTextContent(
      "Your Companion will be called Companion.",
    )

    await user.click(screen.getByTestId("companion-onboarding-create"))
    await waitFor(() => expect(harness.create).toHaveBeenCalledWith({ displayName: "Companion" }))
    expect(await screen.findByTestId("agent-route")).toBeVisible()
  })

  it("completes with every step skipped, creating the defaults", async () => {
    const user = userEvent.setup()
    harness.create.mockResolvedValue(companion("c2", "Companion"))
    renderOnboarding(true)

    await user.click(screen.getByTestId("companion-onboarding-skip-setup"))
    expect(screen.getByTestId("companion-onboarding-finish")).toBeVisible()
    await user.click(screen.getByTestId("companion-onboarding-create"))

    await waitFor(() => expect(harness.create).toHaveBeenCalledWith({ displayName: "Companion" }))
    expect(await screen.findByTestId("agent-route")).toBeVisible()
  })

  it("trims a typed name and skips the remaining steps", async () => {
    const user = userEvent.setup()
    harness.create.mockResolvedValue(companion("c3", "Mia"))
    renderOnboarding(false)

    await user.click(screen.getByTestId("companion-onboarding-next"))
    await user.type(screen.getByTestId("companion-onboarding-name-input"), "  Mia  ")
    await user.click(screen.getByTestId("companion-onboarding-next"))

    // No app surface: the apps step does not exist at all.
    expect(screen.queryByTestId("companion-onboarding-apps")).toBeNull()
    expect(screen.getByTestId("companion-onboarding-summary")).toHaveTextContent(
      "Your Companion will be called Mia.",
    )
    await user.click(screen.getByTestId("companion-onboarding-create"))
    await waitFor(() => expect(harness.create).toHaveBeenCalledWith({ displayName: "Mia" }))
  })

  it("links to the app surface only when it is available", async () => {
    const user = userEvent.setup()
    const onClose = renderOnboarding(true)

    await user.click(screen.getByTestId("companion-onboarding-next"))
    await user.click(screen.getByTestId("companion-onboarding-next"))
    await user.click(screen.getByTestId("companion-onboarding-apps-link"))

    expect(await screen.findByTestId("apps-route")).toBeVisible()
    expect(onClose).toHaveBeenCalled()
    expect(harness.create).not.toHaveBeenCalled()
  })

  it("keeps the dialog open with an error when the create fails", async () => {
    const user = userEvent.setup()
    harness.create.mockRejectedValue(new Error("offline"))
    renderOnboarding(false)

    await user.click(screen.getByTestId("companion-onboarding-skip-setup"))
    await user.click(screen.getByTestId("companion-onboarding-create"))

    expect(await screen.findByTestId("companion-onboarding-error")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-finish")).toBeVisible()
    expect(screen.queryByTestId("agent-route")).toBeNull()
  })

  it("closes on Escape without creating anything", async () => {
    const user = userEvent.setup()
    const onClose = renderOnboarding(false)

    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalled()
    expect(harness.create).not.toHaveBeenCalled()
  })

  it("keeps Tab inside the dialog", async () => {
    const user = userEvent.setup()
    renderOnboarding(false)

    // Focus starts on the first control (close); the cycle wraps both ways.
    const close = screen.getByTestId("companion-onboarding-close")
    const last = screen.getByTestId("companion-onboarding-next")
    expect(close).toHaveFocus()

    await user.tab({ shift: true })
    expect(last).toHaveFocus()
    await user.tab()
    expect(close).toHaveFocus()
  })
})
