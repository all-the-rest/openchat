import type { Companion, PetRecord } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionProfile } from "../src/companion/CompanionProfile"
import { I18nProvider } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

const harness = vi.hoisted(() => ({
  sessions: [] as Array<{ id: string; paused?: boolean }>,
  refresh: vi.fn(),
  listCompanions: vi.fn(),
  updateCompanion: vi.fn(),
  pauseCompanion: vi.fn(),
  resumeCompanion: vi.fn(),
  freezeCompanion: vi.fn(),
  unfreezeCompanion: vi.fn(),
  deleteCompanion: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({ sessions: harness.sessions, refresh: harness.refresh }),
}))

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: harness.listPets, petSheetUrl: harness.petSheetUrl },
}))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: harness }
})

function companion(overrides: Partial<Companion> = {}): Companion {
  return {
    id: "c1",
    agentID: "general",
    sessionID: "ses_1",
    displayName: "Mia",
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  }
}

const pet: PetRecord = {
  id: "pet_1",
  name: "Mia",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function renderProfile(record = companion(), onClose = vi.fn()) {
  render(
    <I18nProvider initialLocale="en">
      <MotionProvider>
        <MemoryRouter initialEntries={["/agent/c1"]}>
          <Routes>
            <Route
              path="/agent/:companionId"
              element={<CompanionProfile companion={record} onClose={onClose} />}
            />
            <Route path="/" element={<p data-testid="home-page">home</p>} />
          </Routes>
        </MemoryRouter>
      </MotionProvider>
    </I18nProvider>,
  )
  return onClose
}

beforeEach(() => {
  harness.sessions = []
  harness.refresh.mockReset().mockResolvedValue(undefined)
  harness.listCompanions.mockReset().mockResolvedValue([])
  harness.updateCompanion.mockReset().mockResolvedValue(companion())
  harness.pauseCompanion.mockReset().mockResolvedValue({ ok: true })
  harness.resumeCompanion.mockReset().mockResolvedValue({ ok: true })
  harness.freezeCompanion.mockReset().mockResolvedValue(companion())
  harness.unfreezeCompanion.mockReset().mockResolvedValue(companion())
  harness.deleteCompanion.mockReset().mockResolvedValue({ ok: true })
})

describe("companion profile menu", () => {
  it("pauses and resumes from the real session state, with no restart button", async () => {
    const user = userEvent.setup()
    renderProfile()

    const toggle = await screen.findByTestId("companion-profile-pause")
    expect(toggle).toHaveTextContent("Pause Mia")
    expect(screen.queryByText(/restart/i)).toBeNull()

    await user.click(toggle)
    await waitFor(() => expect(harness.pauseCompanion).toHaveBeenCalledWith("c1"))
    await waitFor(() => expect(harness.refresh).toHaveBeenCalled())
  })

  it("resumes a paused Companion", async () => {
    const user = userEvent.setup()
    harness.sessions = [{ id: "ses_1", paused: true }]
    renderProfile()

    await user.click(await screen.findByTestId("companion-profile-pause"))
    await waitFor(() => expect(harness.resumeCompanion).toHaveBeenCalledWith("c1"))
    expect(harness.pauseCompanion).not.toHaveBeenCalled()
  })

  it("freezes and unfreezes from the recorded schedule ids", async () => {
    const user = userEvent.setup()
    const frozen = companion({ frozenScheduleIDs: ["sch_1"] })
    renderProfile(frozen)

    const toggle = await screen.findByTestId("companion-profile-freeze")
    expect(toggle).toHaveTextContent("Unfreeze Mia")
    expect(screen.getByText("Frozen")).toBeVisible()
    await user.click(toggle)
    await waitFor(() => expect(harness.unfreezeCompanion).toHaveBeenCalledWith("c1"))
  })

  it("freezes an unfrozen Companion", async () => {
    const user = userEvent.setup()
    renderProfile()

    const toggle = await screen.findByTestId("companion-profile-freeze")
    expect(toggle).toHaveTextContent("Freeze Mia")
    await user.click(toggle)
    await waitFor(() => expect(harness.freezeCompanion).toHaveBeenCalledWith("c1"))
  })

  it("confirms deletion by naming the conversation and its automations, then returns home", async () => {
    const user = userEvent.setup()
    const onClose = renderProfile(companion({ frozenScheduleIDs: ["sch_1"] }))

    await user.click(await screen.findByTestId("companion-profile-delete"))
    const confirm = await screen.findByTestId("companion-delete-confirm-panel")
    expect(confirm).toHaveTextContent("Conversation: Mia")
    expect(confirm).toHaveTextContent("1 frozen automation stays in place.")
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()

    await user.click(screen.getByTestId("companion-delete-confirm"))
    await waitFor(() => expect(harness.deleteCompanion).toHaveBeenCalledWith("c1"))
    expect(await screen.findByTestId("home-page")).toBeVisible()
    expect(onClose).toHaveBeenCalled()
  })

  it("keeps state unchanged and reports a failed action", async () => {
    const user = userEvent.setup()
    harness.freezeCompanion.mockRejectedValue(new Error("boom"))
    renderProfile()

    await user.click(await screen.findByTestId("companion-profile-freeze"))
    expect(await screen.findByTestId("companion-profile-error")).toHaveTextContent(
      "The action failed. Nothing changed.",
    )
    expect(await screen.findByTestId("companion-profile-freeze")).toBeEnabled()
  })

  it("moves focus into the confirmation and back to Delete on cancel", async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(await screen.findByTestId("companion-profile-delete"))
    const cancel = await screen.findByRole("button", { name: "Cancel" })
    expect(cancel).toHaveFocus()

    await user.click(cancel)
    expect(await screen.findByTestId("companion-profile-delete")).toHaveFocus()
    expect(screen.queryByTestId("companion-delete-confirm-panel")).toBeNull()
  })

  it("closes on an outside pointerdown, but not while a request is working", async () => {
    const user = userEvent.setup()
    const onClose = renderProfile()

    fireEvent.pointerDown(document.body)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("ignores outside pointerdown while an action is pending", async () => {
    const user = userEvent.setup()
    let finish: (value: Companion) => void = () => undefined
    harness.freezeCompanion.mockImplementation(
      () => new Promise<Companion>((resolve) => { finish = resolve }),
    )
    const onClose = renderProfile()

    await user.click(await screen.findByTestId("companion-profile-freeze"))
    fireEvent.pointerDown(document.body)
    expect(onClose).not.toHaveBeenCalled()

    finish(companion())
    await waitFor(() => expect(screen.getByTestId("companion-profile-freeze")).toBeEnabled())
  })

  it("renders the Companion's stored pet sheet in the tile", async () => {
    harness.listPets.mockResolvedValue([pet])
    renderProfile(companion({ petID: "pet_1" }))

    const tile = await screen.findByTestId("companion-profile-pet")
    const sprite = tile.querySelector(".pet-sprite") as HTMLElement
    await waitFor(() =>
      expect(sprite.style.backgroundImage).toContain("/api/pets/pet_1/sheet"),
    )
  })

  it("falls back to the shipped cat for a pet this owner cannot resolve", async () => {
    harness.listPets.mockResolvedValue([pet])
    renderProfile(companion({ petID: "another-owner-pet" }))

    const tile = await screen.findByTestId("companion-profile-pet")
    const sprite = tile.querySelector(".pet-sprite") as HTMLElement
    expect(sprite.style.backgroundImage).toContain("/pets/cat-spritesheet.png")
    expect(harness.petSheetUrl).not.toHaveBeenCalledWith("another-owner-pet")
  })

  it("portals the dialog to the body and keeps the profile open on presses inside it", async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(await screen.findByTestId("companion-profile-pet"))
    const dialog = await screen.findByTestId("pet-selection-dialog")
    // The sidebar drawer carries a transform, so a fixed dialog must not be
    // rendered inside it; the overlay is a direct child of the body.
    expect(dialog.closest("[data-pet-dialog]")?.parentElement).toBe(document.body)

    // A press inside the portaled overlay is outside the popover's DOM but
    // must not close the profile (which would silently drop the draft).
    await user.click(screen.getByTestId("pet-selection-nickname"))
    expect(screen.getByTestId("companion-profile")).toBeInTheDocument()
  })

  it("opens the one selection dialog from the pet tile and from the name", async () => {
    const user = userEvent.setup()
    renderProfile()

    await user.click(await screen.findByTestId("companion-profile-pet"))
    expect(await screen.findByTestId("pet-selection-dialog")).toBeInTheDocument()

    // Escape closes the dialog only; the profile popover stays open and focus
    // returns to the tile that opened it.
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("pet-selection-dialog")).toBeNull())
    expect(screen.getByTestId("companion-profile")).toBeInTheDocument()
    expect(screen.getByTestId("companion-profile-pet")).toHaveFocus()

    await user.click(screen.getByTestId("companion-profile-name"))
    expect(await screen.findByTestId("pet-selection-dialog")).toBeInTheDocument()
  })

  it("backs out of the delete confirmation before closing the profile (#213)", async () => {
    const user = userEvent.setup()
    const onClose = renderProfile()

    await user.click(await screen.findByTestId("companion-profile-delete"))
    expect(screen.getByTestId("companion-delete-confirm-panel")).toBeInTheDocument()

    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("companion-delete-confirm-panel")).toBeNull()
    expect(screen.getByTestId("companion-profile")).toBeInTheDocument()
    expect(screen.getByTestId("companion-profile-delete")).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()

    await user.keyboard("{Escape}")
    expect(onClose).toHaveBeenCalled()
  })
})
