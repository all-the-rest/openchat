import type { Companion, Message, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { SessionsProvider } from "../src/chat/sessions"
import { CompanionPage } from "../src/companion/CompanionPage"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  listCompanions: vi.fn(),
  updateCompanion: vi.fn(),
  pauseCompanion: vi.fn(),
  resumeCompanion: vi.fn(),
  freezeCompanion: vi.fn(),
  unfreezeCompanion: vi.fn(),
  deleteCompanion: vi.fn(),
  listPets: vi.fn(),
  petSheetUrl: vi.fn((id: string) => `/api/pets/${encodeURIComponent(id)}/sheet`),
  listMessages: vi.fn(),
  listInbox: vi.fn(),
  listSessions: vi.fn(),
  listPermissions: vi.fn(),
  listForms: vi.fn(),
  chatFiles: vi.fn(),
  jobs: vi.fn(),
  models: vi.fn(),
  agents: vi.fn(),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {},
}))

vi.mock("../src/api/pets", () => ({
  petsApi: { listPets: mocks.listPets, petSheetUrl: mocks.petSheetUrl },
}))

class FakeEventSource {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const companion: Companion = {
  id: "c1",
  agentID: "general",
  sessionID: "ses_1",
  displayName: "Mia",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

const session: SessionInfo = {
  id: "ses_1",
  title: "Mia",
  directory: "/workspace",
  created: 1,
  updated: 1,
  pinned: false,
  archived: false,
  paused: false,
}

function renderApp(entry = "/agent/c1", locale: "en" | "de" = "en") {
  render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          <SessionsProvider>
            <EventStreamProvider>
              <MemoryRouter initialEntries={[entry]}>
                <Routes>
                  <Route path="/agent/:companionId" element={<CompanionPage />} />
                  <Route path="/c/:sessionId" element={<ChatPage />} />
                  <Route path="/" element={<p data-testid="home-page">home</p>} />
                </Routes>
              </MemoryRouter>
            </EventStreamProvider>
          </SessionsProvider>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeEventSource)
  mocks.listCompanions.mockReset().mockResolvedValue([companion])
  mocks.listPets.mockReset().mockResolvedValue([])
  mocks.listMessages.mockReset().mockResolvedValue([] as Message[])
  mocks.listInbox.mockReset().mockResolvedValue([])
  mocks.listSessions.mockReset().mockResolvedValue([session])
  mocks.listPermissions.mockReset().mockResolvedValue([])
  mocks.listForms.mockReset().mockResolvedValue([])
  mocks.chatFiles.mockReset().mockResolvedValue({ files: [], usage: null })
  mocks.jobs.mockReset().mockResolvedValue([])
  mocks.models.mockReset().mockResolvedValue([])
  mocks.agents.mockReset().mockResolvedValue([])
  mocks.pauseCompanion.mockReset().mockResolvedValue({ ok: true })
  mocks.resumeCompanion.mockReset().mockResolvedValue({ ok: true })
  mocks.freezeCompanion.mockReset().mockResolvedValue(companion)
  mocks.unfreezeCompanion.mockReset().mockResolvedValue(companion)
  mocks.deleteCompanion.mockReset().mockResolvedValue({ ok: true })
  mocks.updateCompanion.mockReset().mockResolvedValue(companion)
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("Companion header cluster", () => {
  it("renders on the Companion route", async () => {
    renderApp()

    const header = await screen.findByTestId("companion-header")
    expect(header).toBeVisible()
    expect(within(header).getByTestId("companion-header-profile")).toHaveTextContent("Mia")
    expect(within(header).getAllByRole("button")).toHaveLength(5)
    // The header slot replaced ChatPage's own h1 block; the page keeps one.
    expect(screen.getByRole("heading", { level: 1, name: "Mia" })).toBeVisible()
  })

  it("keeps the ordinary chat header unchanged", async () => {
    renderApp("/c/ses_1")

    expect(await screen.findByRole("heading", { name: "Mia" })).toBeVisible()
    expect(screen.queryByTestId("companion-header")).toBeNull()
    expect(screen.queryByTestId("companion-header-profile")).toBeNull()
  })

  it("opens the profile from the centred trigger and closes it again", async () => {
    const user = userEvent.setup()
    renderApp()

    const trigger = await screen.findByTestId("companion-header-profile")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)
    expect(await screen.findByTestId("companion-profile")).toBeVisible()
    expect(trigger).toHaveAttribute("aria-expanded", "true")

    await user.click(trigger)
    await waitFor(() => expect(screen.queryByTestId("companion-profile")).toBeNull())
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("closes the profile on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup()
    renderApp()

    const trigger = await screen.findByTestId("companion-header-profile")
    await user.click(trigger)
    await screen.findByTestId("companion-profile")
    await user.keyboard("{Escape}")

    await waitFor(() => expect(screen.queryByTestId("companion-profile")).toBeNull())
    expect(trigger).toHaveFocus()
  })

  it("walks the profile controls with arrow keys", async () => {
    const user = userEvent.setup()
    renderApp()

    await user.click(await screen.findByTestId("companion-header-profile"))
    await waitFor(() => expect(screen.getByTestId("companion-profile-pet")).toHaveFocus())

    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("companion-profile-name")).toHaveFocus()
    await user.keyboard("{ArrowUp}")
    expect(screen.getByTestId("companion-profile-pet")).toHaveFocus()
  })

  it("exposes an explanation on the unavailable call control", async () => {
    renderApp()

    const call = await screen.findByTestId("companion-header-call")
    expect(call).toHaveAttribute("aria-disabled", "true")
    // UI-11: one muted foreground treatment; opacity is not stacked on top.
    expect(call.querySelector("svg")).toHaveClass("text-muted")
    expect(call).not.toHaveClass("opacity-60")
    expect(call).toHaveAccessibleDescription(
      "Calling is not available yet: the host offers no call backend.",
    )
    // aria-disabled keeps it in the tab order, so the reason is reachable.
    call.focus()
    expect(call).toHaveFocus()
  })

  it("enables activity once the shared jobs response arrives", async () => {
    renderApp()

    const activity = await screen.findByTestId("companion-header-activity")
    await waitFor(() => expect(activity).not.toHaveAttribute("aria-disabled"))
    expect(activity).toHaveAttribute("aria-haspopup", "dialog")
    expect(mocks.jobs).toHaveBeenCalled()
  })

  it("keeps the trigger shrinkable for a long Companion name", async () => {
    const longName =
      "Companion with a deliberately long display name that must truncate in the header"
    mocks.listCompanions.mockResolvedValue([{ ...companion, displayName: longName }])
    renderApp()

    const trigger = await screen.findByTestId("companion-header-profile")
    expect(trigger).toHaveClass("min-w-0", "max-w-full")
    expect(within(trigger).getByText(longName)).toHaveClass("truncate")
    // sm+ reserves the action cluster's width on both sides, so the trigger
    // stays centred and the icons can never cover it.
    expect(screen.getByTestId("companion-header")).toHaveClass(
      "sm:grid-cols-[var(--companion-actions)_minmax(0,1fr)_var(--companion-actions)]",
    )
  })

  it("adds the pinned contact and browser rows to the header profile", async () => {
    const user = userEvent.setup()
    renderApp()

    await user.click(await screen.findByTestId("companion-header-profile"))
    const call = await screen.findByTestId("companion-profile-call")
    // Anchored to the trigger at narrow widths, centred under it at sm+.
    expect(screen.getByTestId("companion-profile")).toHaveClass("start-0", "sm:start-1/2")
    expect(call).toHaveAttribute("aria-disabled", "true")
    expect(call).toHaveAccessibleDescription(
      "Calling is not available yet: the host offers no call backend.",
    )
    expect(screen.getByTestId("companion-profile-channel")).toHaveAccessibleDescription(
      "Channel contact is not available in this version.",
    )
    expect(screen.getByTestId("companion-profile-browser")).toHaveTextContent("Mia's browser")
    expect(screen.getByTestId("companion-profile-browser")).toHaveAccessibleDescription(
      "The browser view is not available yet: the host offers no browser pane.",
    )
    // No activity time is reported by any backend, so no last-active line.
    expect(screen.queryByText(/last active/i)).toBeNull()
  })

  it("opens the one pet selection dialog from the customise action", async () => {
    const user = userEvent.setup()
    renderApp()

    await user.click(await screen.findByTestId("companion-header-customise"))
    expect(await screen.findByTestId("pet-selection-dialog")).toBeVisible()
  })

  it("navigates the more menu with arrows and restores focus on Escape", async () => {
    const user = userEvent.setup()
    renderApp()

    const more = await screen.findByTestId("companion-header-more")
    await user.click(more)
    const menu = await screen.findByTestId("companion-more-menu")
    const items = within(menu).getAllByRole("menuitem")
    expect(items).toHaveLength(3)
    // The disabled browser entry is skipped for the initial focus.
    await waitFor(() => expect(items[1]).toHaveFocus())

    await user.keyboard("{ArrowUp}")
    expect(items[0]).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(items[1]).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(items[2]).toHaveFocus()
    await user.keyboard("{ArrowUp}")
    expect(items[1]).toHaveFocus()
    await user.keyboard("{End}")
    expect(items[2]).toHaveFocus()
    await user.keyboard("{Home}")
    expect(items[0]).toHaveFocus()

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("companion-more-menu")).toBeNull())
    expect(more).toHaveFocus()
  })

  it("explains the unavailable browser in the more menu", async () => {
    const user = userEvent.setup()
    renderApp()

    await user.click(await screen.findByTestId("companion-header-more"))
    const browser = await screen.findByTestId("companion-more-browser")
    expect(browser).toHaveTextContent("Mia's browser")
    expect(browser).toHaveAttribute("aria-disabled", "true")
    expect(browser).toHaveAccessibleDescription(
      "The browser view is not available yet: the host offers no browser pane.",
    )
  })

  it("pauses through the BFF from the more menu", async () => {
    const user = userEvent.setup()
    renderApp()

    const more = await screen.findByTestId("companion-header-more")
    await user.click(more)
    await user.click(await screen.findByTestId("companion-more-pause"))

    await waitFor(() => expect(mocks.pauseCompanion).toHaveBeenCalledWith("c1"))
    await waitFor(() => expect(screen.queryByTestId("companion-more-menu")).toBeNull())
    expect(more).toHaveFocus()
  })

  it("does not pull focus back when the owner moved on during a pause", async () => {
    const user = userEvent.setup()
    let finish: () => void = () => undefined
    mocks.pauseCompanion.mockImplementation(
      () => new Promise<void>((resolve) => { finish = resolve }),
    )
    renderApp()

    await user.click(await screen.findByTestId("companion-header-more"))
    await user.click(await screen.findByTestId("companion-more-pause"))
    const composer = screen.getByTestId("composer")
    await user.click(composer)
    expect(composer).toHaveFocus()

    finish()
    await waitFor(() => expect(screen.queryByTestId("companion-more-menu")).toBeNull())
    expect(composer).toHaveFocus()
  })

  it("drops a late pause error once the menu was closed", async () => {
    const user = userEvent.setup()
    let fail: (error: Error) => void = () => undefined
    mocks.pauseCompanion.mockImplementation(
      () => new Promise<void>((_, reject) => { fail = reject }),
    )
    renderApp()

    const more = await screen.findByTestId("companion-header-more")
    await user.click(more)
    await user.click(await screen.findByTestId("companion-more-pause"))
    await user.click(more)
    await waitFor(() => expect(screen.queryByTestId("companion-more-menu")).toBeNull())

    await act(async () => {
      fail(new Error("boom"))
      await Promise.resolve()
    })

    await user.click(more)
    await screen.findByTestId("companion-more-menu")
    expect(screen.queryByTestId("companion-more-error")).toBeNull()
  })

  it("clears a shown pause error when the trigger closes the menu", async () => {
    const user = userEvent.setup()
    mocks.pauseCompanion.mockRejectedValue(new Error("boom"))
    renderApp()

    const more = await screen.findByTestId("companion-header-more")
    await user.click(more)
    await user.click(await screen.findByTestId("companion-more-pause"))
    expect(await screen.findByTestId("companion-more-error")).toBeVisible()

    await user.click(more)
    await waitFor(() => expect(screen.queryByTestId("companion-more-menu")).toBeNull())
    await user.click(more)
    await screen.findByTestId("companion-more-menu")
    expect(screen.queryByTestId("companion-more-error")).toBeNull()
  })

  it("offers no destructive session action from the header", async () => {
    const user = userEvent.setup()
    renderApp()

    const header = await screen.findByTestId("companion-header")
    expect(screen.queryByTestId("session-menu")).toBeNull()
    expect(within(header).queryByRole("button", { name: /delete|archive|rename/i })).toBeNull()

    await user.click(screen.getByTestId("companion-header-more"))
    const menu = await screen.findByTestId("companion-more-menu")
    expect(within(menu).queryByText(/delete|archive|rename/i)).toBeNull()
  })

  it("renders the German catalogue", async () => {
    renderApp("/agent/c1", "de")

    const call = await screen.findByTestId("companion-header-call")
    expect(call).toHaveAccessibleName("Begleiter anrufen")
    expect(call).toHaveAccessibleDescription(
      "Anrufen ist noch nicht verfügbar: Der Host bietet kein Anruf-Backend.",
    )
  })
})
