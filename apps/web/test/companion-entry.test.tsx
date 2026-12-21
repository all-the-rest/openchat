import type { Companion, PetRecord } from "@openchat/contracts"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionEntry } from "../src/companion/CompanionEntry"
import { I18nProvider } from "../src/i18n/provider"
import { MotionProvider } from "../src/theme/motion"

const mocks = vi.hoisted(() => ({
  listCompanions: vi.fn(),
  agents: vi.fn(),
  createCompanion: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
}))

const signals = vi.hoisted(() => ({
  sessions: [] as Array<{ id: string; paused?: boolean }>,
  requests: [] as Array<{ sessionID: string }>,
  approvalsLoaded: true,
  approvalsFailed: false,
}))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: mocks.listPets, petSheetUrl: mocks.petSheetUrl },
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({ sessions: signals.sessions, refresh: vi.fn() }),
}))

vi.mock("../src/approvals/usePendingApprovals", () => ({
  usePendingApprovals: () => ({
    data: signals.approvalsLoaded
      ? { requests: signals.requests, handoffs: [] }
      : null,
    loading: !signals.approvalsLoaded,
    failed: signals.approvalsFailed,
    reload: vi.fn(),
  }),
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

const pet: PetRecord = {
  id: "pet_1",
  name: "Mia",
  atlas: { width: 1536, height: 2288, version: 2 },
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function renderEntry(route = "/agent/c1") {
  return render(
    <I18nProvider initialLocale="en">
      <MotionProvider>
        <MemoryRouter initialEntries={[route]}>
          <CompanionEntry />
          <Routes>
            <Route path="/agent/:companionId" element={<p data-testid="chat-route">companion chat</p>} />
          </Routes>
        </MemoryRouter>
      </MotionProvider>
    </I18nProvider>,
  )
}

beforeEach(() => {
  mocks.listCompanions.mockReset().mockResolvedValue([])
  mocks.agents.mockReset().mockResolvedValue([{ id: "general", name: "General" }])
  mocks.createCompanion.mockReset()
  mocks.listPets.mockReset().mockResolvedValue([])
  mocks.petSheetUrl.mockReset().mockImplementation((id: string) => `/api/pets/${id}/sheet`)
  signals.sessions = []
  signals.requests = []
  signals.approvalsLoaded = true
  signals.approvalsFailed = false
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("companion sidebar entry", () => {
  it("renders one row per Companion and marks only the open row active", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia"), companion("c2", "Otto")])
    renderEntry()

    expect(await screen.findByTestId("companion-list")).toBeVisible()
    expect(screen.getAllByTestId("companion-row")).toHaveLength(2)
    expect(screen.getByText("Mia")).toBeVisible()
    expect(screen.getByText("Otto")).toBeVisible()
    const [first, second] = screen.getAllByTestId("companion-row")
    expect(first).toHaveClass("bg-selected")
    expect(second).not.toHaveClass("bg-selected")
    expect(screen.getAllByTestId("companion-profile-trigger")).toHaveLength(2)
  })

  it("renders each Companion's resolved pet sheet and the preset fallback", async () => {
    mocks.listCompanions.mockResolvedValue([
      { ...companion("c1", "Mia"), petID: "pet_1" },
      { ...companion("c2", "Otto"), petID: "another-owner-pet" },
    ])
    mocks.listPets.mockResolvedValue([pet])
    renderEntry()

    const rows = await screen.findAllByTestId("companion-row")
    const sprite = (id: string) => {
      const row = rows.find((entry) => entry.dataset.companionId === id)
      return row?.querySelector(".pet-sprite") as HTMLElement
    }
    await waitFor(() =>
      expect(sprite("c1").style.backgroundImage).toContain("/api/pets/pet_1/sheet"),
    )
    expect(sprite("c2").style.backgroundImage).toContain("/pets/cat-spritesheet.png")
  })

  it("closes the open profile from its own trigger with several rows", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia"), companion("c2", "Otto")])
    renderEntry()

    await screen.findByTestId("companion-list")
    const [first] = screen.getAllByTestId("companion-profile-trigger")
    await userEvent.click(first!)
    expect(first).toHaveAttribute("aria-expanded", "true")
    await userEvent.click(first!)
    expect(first).toHaveAttribute("aria-expanded", "false")
  })

  it("labels the profile trigger with the panel it controls", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    renderEntry()

    const trigger = await screen.findByTestId("companion-profile-trigger")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).not.toHaveAttribute("aria-controls")

    await userEvent.click(trigger)
    const panel = await screen.findByTestId("companion-profile")
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(trigger).toHaveAttribute("aria-controls", panel.id)
  })

  it("shows one create row and no fake conversation when none exist", async () => {
    renderEntry()

    const create = await screen.findByTestId("companion-new")
    expect(create).toHaveTextContent("New Companion")
    expect(screen.queryByTestId("companion-row")).toBeNull()
    expect(screen.queryByTestId("companion-list")).toBeNull()
    expect(screen.getByTestId("chat-route")).toBeVisible()
    expect(mocks.listPets).not.toHaveBeenCalled()
  })

  it("adds the row only after the BFF answers", async () => {
    const user = userEvent.setup()
    let resolveCreate: (value: Companion) => void = () => undefined
    mocks.createCompanion.mockImplementation(
      () => new Promise<Companion>((resolve) => { resolveCreate = resolve }),
    )
    renderEntry()

    await user.click(await screen.findByTestId("companion-new"))
    const dialog = await screen.findByTestId("companion-create-dialog")
    expect(screen.getByTestId("companion-create-agent")).toBeEnabled()

    await user.type(screen.getByTestId("companion-create-name"), "Mia")
    await user.click(screen.getByTestId("companion-create-submit"))
    await waitFor(() => expect(screen.getByTestId("companion-create-submit")).toHaveTextContent("Creating…"))

    // The pending create has not touched the list yet.
    expect(screen.queryByTestId("companion-row")).toBeNull()

    const created = companion("c1", "Mia")
    mocks.listCompanions.mockResolvedValue([created])
    resolveCreate(created)

    expect(await screen.findByTestId("companion-row")).toHaveTextContent("Mia")
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
  })

  it("reports a failed load with a retry and never fabricates rows", async () => {
    mocks.listCompanions.mockRejectedValueOnce(new Error("offline"))
    renderEntry()

    expect(await screen.findByText("Companions could not be loaded.")).toBeVisible()
    expect(screen.queryByTestId("companion-row")).toBeNull()
    expect(screen.queryByTestId("companion-new")).toBeNull()

    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("companion-row")).toHaveTextContent("Mia")
  })

  it("reports active, paused and waiting from the shipped signals", async () => {
    mocks.listCompanions.mockResolvedValue([
      companion("c1", "Mia"),
      companion("c2", "Otto"),
      companion("c3", "Nia"),
    ])
    signals.sessions = [
      { id: "ses_c1", paused: false },
      { id: "ses_c2", paused: true },
      { id: "ses_c3", paused: false },
    ]
    signals.requests = [{ sessionID: "ses_c3" }]
    renderEntry()

    await screen.findByTestId("companion-list")
    const statusOf = (id: string) =>
      screen
        .getAllByTestId("companion-row")
        .find((row) => row.dataset.companionId === id)
        ?.querySelector('[data-testid="companion-status"]')
    expect(statusOf("c1")).toHaveAttribute("data-status", "active")
    expect(statusOf("c2")).toHaveAttribute("data-status", "paused")
    expect(statusOf("c3")).toHaveAttribute("data-status", "waiting")
    expect(screen.getAllByTestId("companion-status")).toHaveLength(3)
  })

  it("omits the helper line when the session is not known", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    renderEntry()

    await screen.findByTestId("companion-row")
    expect(screen.queryByTestId("companion-status")).toBeNull()
  })

  it("does not claim active while the approvals queue is unloaded", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    signals.sessions = [{ id: "ses_c1", paused: false }]
    signals.approvalsLoaded = false
    renderEntry()

    await screen.findByTestId("companion-row")
    expect(screen.queryByTestId("companion-status")).toBeNull()
  })

  it("does not claim active from a failed approvals poll with stale rows", async () => {
    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    signals.sessions = [{ id: "ses_c1", paused: false }]
    signals.requests = [{ sessionID: "ses_c1" }]
    signals.approvalsFailed = true
    renderEntry()

    await screen.findByTestId("companion-row")
    expect(screen.queryByTestId("companion-status")).toBeNull()
  })

  it("offers first-run setup from the empty state and hides it with a Companion", async () => {
    renderEntry()
    expect(await screen.findByTestId("companion-onboarding-card")).toBeVisible()
    expect(screen.getByTestId("companion-onboarding-start")).toBeVisible()

    mocks.listCompanions.mockResolvedValue([companion("c1", "Mia")])
    // The shared store re-reads after writes; a remount is the test's clean read.
    cleanup()
    renderEntry()
    await screen.findByTestId("companion-list")
    expect(screen.queryByTestId("companion-onboarding-card")).toBeNull()
  })
})
