import type { SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { RECENT_COLLAPSED_STORAGE_KEY } from "../src/chat/session-groups"
import { SessionHistory } from "../src/chat/SessionHistory"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Issue #208: history rows expose their own actions menu (rename, pin,
 * archive, delete) backed by the same session mutations as the header menu,
 * announcements survive the row update, and the Recent section collapses
 * with remembered state. jsdom cannot evaluate Tailwind, so visual states are
 * pinned by classes/attributes.
 */

const mocks = vi.hoisted(() => ({
  listSessions: vi.fn(),
  renameSession: vi.fn(),
  deleteSession: vi.fn(),
  setSessionFlags: vi.fn(),
  pendingApprovals: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

vi.mock("../src/auth/provider", () => ({
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    displayName: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

function session(partial: Partial<SessionInfo> & { id: string; title: string }): SessionInfo {
  return {
    directory: "/workspace",
    created: 1,
    updated: 2,
    pinned: false,
    archived: false,
    paused: false,
    ...partial,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}</output>
}

function renderSidebar(initialPath = "/") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[initialPath]}>
          <SessionsProvider>
            <SessionSidebar />
            <LocationProbe />
          </SessionsProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listSessions.mockResolvedValue([])
  mocks.pendingApprovals.mockResolvedValue({
    requests: [],
    handoffs: [],
    sessionsChecked: 0,
    sessionsFailed: 0,
    truncated: false,
    handoffsSupported: false,
  })
  window.localStorage.clear()
})

describe("sidebar row actions", () => {
  it("opens the row menu from the keyboard and returns focus on Escape", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    renderSidebar()

    const trigger = await screen.findByRole("button", { name: "Chat actions for Alpha notes" })
    expect(trigger.closest("a")).toBeNull()
    trigger.focus()
    await user.keyboard("{Enter}")

    const menu = screen.getByRole("menu", { name: "Chat actions" })
    expect(within(menu).getByTestId("session-row-rename")).toHaveFocus()
    await user.keyboard("{ArrowDown}")
    expect(within(menu).getByTestId("session-row-pin")).toHaveFocus()
    await user.keyboard("{Escape}")

    expect(screen.queryByTestId("session-row-menu-panel")).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it("renames through the sessions store and updates the row in place", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    mocks.renameSession.mockImplementation(async (id: string, title: string) =>
      session({ id, title }),
    )
    renderSidebar()

    await screen.findByText("Alpha notes")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-rename"))
    const input = screen.getByLabelText("Chat title")
    await user.clear(input)
    await user.type(input, "Renamed plan")
    await user.click(screen.getByTestId("chat-rename-save"))

    await waitFor(() => expect(mocks.renameSession).toHaveBeenCalledWith("ses_a", "Renamed plan"))
    expect(await screen.findByText("Renamed plan")).toBeVisible()
    expect(screen.queryByText("Alpha notes")).toBeNull()
    expect(screen.getByTestId("sidebar-status")).toHaveTextContent("Chat renamed.")
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/)
  })

  it("pins through the same flag mutation and announces it", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    mocks.setSessionFlags.mockImplementation(async (id: string, flags: { pinned?: boolean }) =>
      session({ id, title: "Alpha notes", pinned: flags.pinned ?? false }),
    )
    renderSidebar()

    await screen.findByText("Alpha notes")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-pin"))

    await waitFor(() => expect(mocks.setSessionFlags).toHaveBeenCalledWith("ses_a", { pinned: true }))
    await waitFor(() => expect(screen.getByTestId("sidebar-status")).toHaveTextContent("Chat pinned."))
    const pinned = screen.getByTestId("sidebar-pinned-list")
    expect(within(pinned).getByText("Alpha notes")).toBeVisible()
    // The row moved sections; focus follows it instead of falling to <body>.
    await waitFor(() => expect(within(pinned).getByTestId("session-row-menu")).toHaveFocus())
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/)

    // The stored flag flips the item label without a reload.
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    expect(screen.getByTestId("session-row-pin")).toHaveTextContent("Unpin chat")
  })

  it("restores pinned-row focus after a later committed list update", async () => {
    const user = userEvent.setup()
    let complete!: (value: boolean) => void
    const onSetPinned = vi.fn(() => new Promise<boolean>((resolve) => { complete = resolve }))
    const onAnnounce = vi.fn()
    const view = (pinned: boolean) => {
      const group = { session: session({ id: "ses_a", title: "Alpha notes", pinned }), children: [], orphan: false }
      return (
        <ThemeProvider initialTheme="dark">
          <I18nProvider initialLocale="en">
            <MemoryRouter>
              <SessionHistory
                pinnedGroups={pinned ? [group] : []}
                mainGroups={pinned ? [] : [group]}
                expanded={new Set()}
                onToggleGroup={() => undefined}
                onSetPinned={onSetPinned}
                onAnnounce={onAnnounce}
              />
              <input aria-label="Outside control" />
            </MemoryRouter>
          </I18nProvider>
        </ThemeProvider>
      )
    }
    const { rerender } = render(view(false))
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-pin"))
    expect(onSetPinned).toHaveBeenCalledWith("ses_a", true)
    // The request resolves before the parent commits the replacement row.
    const frame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0)
      return 1
    })
    try {
      await act(async () => complete(true))
    } finally {
      frame.mockRestore()
    }
    expect(onAnnounce).toHaveBeenCalledWith("Chat pinned.")
    rerender(view(true))
    const row = within(screen.getByTestId("sidebar-pinned-list")).getByTestId("session-row-menu")
    await waitFor(() => expect(row).toHaveFocus())

    await user.click(row)
    await user.click(screen.getByTestId("session-row-pin"))
    expect(onSetPinned).toHaveBeenLastCalledWith("ses_a", false)
    await act(async () => complete(true))
    expect(onAnnounce).toHaveBeenCalledWith("Chat unpinned.")
    rerender(view(false))
    const recent = within(screen.getByTestId("sidebar-recent-list")).getByTestId("session-row-menu")
    await waitFor(() => expect(recent).toHaveFocus())

    await user.click(recent)
    await user.click(screen.getByTestId("session-row-pin"))
    await act(async () => complete(true))
    const outside = screen.getByRole("textbox", { name: "Outside control" })
    await user.click(outside)
    expect(outside).toHaveFocus()
    rerender(view(true))
    expect(outside).toHaveFocus()
  })

  it("archives only after the acknowledgement dialog, without navigating", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    mocks.setSessionFlags.mockImplementation(
      async (id: string, flags: { archived?: boolean }) =>
        session({ id, title: "Alpha notes", archived: flags.archived ?? false }),
    )
    renderSidebar()

    await screen.findByText("Alpha notes")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-archive"))

    const dialog = await screen.findByTestId("chat-archive-dialog")
    const confirm = within(dialog).getByTestId("chat-archive-confirm")
    expect(confirm).toBeDisabled()
    await user.click(within(dialog).getByTestId("chat-archive-ack"))
    await user.click(confirm)

    await waitFor(() =>
      expect(mocks.setSessionFlags).toHaveBeenCalledWith("ses_a", { archived: true }),
    )
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-status")).toHaveTextContent("Chat archived."),
    )
    expect(screen.queryByText("Alpha notes")).toBeNull()
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/)
  })

  it("deletes only after confirmation, announces the removal and leaves the open chat", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([
      session({ id: "ses_a", title: "Alpha notes" }),
      session({ id: "ses_b", title: "Beta notes" }),
    ])
    mocks.deleteSession.mockResolvedValue(undefined)
    renderSidebar("/c/ses_a")

    await screen.findByText("Alpha notes")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-delete"))
    expect(screen.getByTestId("chat-delete-confirm")).toBeInTheDocument()
    await user.click(screen.getByTestId("chat-delete-confirm-button"))

    await waitFor(() => expect(mocks.deleteSession).toHaveBeenCalledWith("ses_a"))
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-status")).toHaveTextContent("Chat deleted."),
    )
    expect(screen.queryByText("Alpha notes")).toBeNull()
    // The removed chat was open: the route leaves it instead of pointing at a
    // session that no longer exists.
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/))
    // Focus moves to the neighbouring row instead of <body>.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Chat actions for Beta notes" })).toHaveFocus(),
    )
  })

  it("announces a refused pin and keeps the menu open with its reason", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    mocks.setSessionFlags.mockRejectedValue(new Error("unsupported"))
    renderSidebar()

    await screen.findByText("Alpha notes")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByTestId("session-row-pin"))

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-status")).toHaveTextContent(
        "The chat could not be pinned.",
      ),
    )
    expect(screen.getByRole("alert")).toHaveTextContent("The chat could not be pinned.")
    expect(screen.getByTestId("session-row-menu-panel")).toBeInTheDocument()
  })

  it("keeps the selected background on the active row only and tints an open menu", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([
      session({ id: "ses_a", title: "Alpha notes" }),
      session({ id: "ses_b", title: "Beta plan", updated: 1 }),
    ])
    renderSidebar("/c/ses_a")

    const active = await screen.findByRole("link", { name: /Alpha notes/ })
    const other = screen.getByRole("link", { name: /Beta plan/ })
    expect(active).toHaveClass("bg-selected")
    expect(other).not.toHaveClass("bg-selected")

    const trigger = screen.getByRole("button", { name: "Chat actions for Alpha notes" })
    expect(trigger).not.toHaveClass("bg-selected")
    await user.click(trigger)
    expect(trigger).toHaveClass("bg-hover")
    expect(active).toHaveClass("bg-selected")
  })
})

describe("sidebar recent section", () => {
  it("collapses the recent heading and remembers it across remounts", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([session({ id: "ses_a", title: "Alpha notes" })])
    const first = renderSidebar()

    const toggle = await screen.findByTestId("sidebar-recent-toggle")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("sidebar-recent-list")).not.toHaveAttribute("hidden")

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("sidebar-recent-list")).toHaveAttribute("hidden")
    expect(window.localStorage.getItem(RECENT_COLLAPSED_STORAGE_KEY)).toBe("1")
    first.unmount()

    renderSidebar()
    expect(await screen.findByTestId("sidebar-recent-toggle")).toHaveAttribute(
      "aria-expanded",
      "false",
    )
    expect(screen.getByTestId("sidebar-recent-list")).toHaveAttribute("hidden")
  })
})
