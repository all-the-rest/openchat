import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { I18nProvider } from "../src/i18n/provider"
import { relativeTime } from "../src/lib/format"
import { ThemeProvider } from "../src/theme/provider"
import { runeRows } from "./rune-session-row-mock"

const mocks = vi.hoisted(() => ({
  sessions: [] as Array<{
    id: string
    title: string
    directory: string
    created: number
    updated: number
    parentID?: string
    pinned: boolean
    archived: boolean
    paused: boolean
  }>,
  setFlags: vi.fn(),
}))

vi.mock("../src/rune/RuneSurface", async () => {
  const { SessionRowSurfaceMock } = await import("./rune-session-row-mock")
  return { RuneSurface: SessionRowSurfaceMock }
})

vi.mock("../src/auth/provider", () => ({
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: mocks.sessions,
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: vi.fn(),
    setFlags: mocks.setFlags,
  }),
}))

beforeEach(() => {
  mocks.sessions = []
  mocks.setFlags.mockReset()
  mocks.setFlags.mockResolvedValue(undefined)
  runeRows.seen.length = 0
  window.localStorage.clear()
})

function renderSidebar() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <SessionSidebar />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("sidebar search entry", () => {
  it("links to /search from inside the navigation landmark", () => {
    renderSidebar()

    const nav = screen.getByRole("navigation", { name: "Main navigation" })
    // The multi-source surface is the explicit scope; bare /search stays chat-only.
    expect(within(nav).getByRole("link", { name: "Search" })).toHaveAttribute(
      "href",
      "/search?scope=all",
    )
  })
})

describe("sidebar title filter", () => {
  it("filters the loaded chats without leaving the sidebar", async () => {
    mocks.sessions = [
      {
        id: "ses_a", title: "Alpha notes", directory: "/w", created: 1, updated: 2,
        pinned: false, archived: false, paused: false,
      },
      {
        id: "ses_b", title: "Beta plan", directory: "/w", created: 2, updated: 1,
        pinned: false, archived: false, paused: false,
      },
    ]
    const user = userEvent.setup()
    renderSidebar()

    expect(screen.getAllByTestId("session-item")).toHaveLength(2)
    const filter = screen.getByLabelText("Filter chats by title")

    await user.type(filter, "alpha")
    // A title filter renders search-hit islands; the host aria-label and the
    // island props carry the title.
    expect(screen.getByTestId("session-search-row")).toHaveAttribute("data-session-id", "ses_a")
    expect(
      runeRows.seen.find((item) => item.island === "openchat-session-search-row")?.props,
    ).toEqual({
      title: "Alpha notes",
      timeText: relativeTime(2, "en"),
      archivedBadgeText: null,
      selected: false,
      seat: 35,
    })
    expect(screen.queryByText("Beta plan")).toBeNull()

    await user.clear(filter)
    expect(screen.getByText("Beta plan")).toBeVisible()

    await user.type(filter, "gamma")
    expect(screen.getByText("No chats match this filter.")).toBeVisible()
    expect(screen.queryAllByTestId("session-item")).toHaveLength(0)
  })
})

function chat(partial: {
  id: string
  title: string
  updated?: number
  parentID?: string
  pinned?: boolean
  archived?: boolean
}) {
  return {
    directory: "/w",
    created: 1,
    updated: partial.updated ?? 2,
    pinned: partial.pinned ?? false,
    archived: partial.archived ?? false,
    paused: false,
    ...partial,
  }
}

describe("sidebar pinned section", () => {
  it("renders only with a pinned chat and does not duplicate it in the main list", () => {
    mocks.sessions = [
      chat({ id: "ses_pin", title: "Pinned plan", updated: 5, pinned: true }),
      chat({ id: "ses_main", title: "Main plan", updated: 9 }),
    ]
    renderSidebar()

    const pinnedList = screen.getByTestId("sidebar-pinned-list")
    expect(within(pinnedList).getByText("Pinned plan")).toBeVisible()
    expect(screen.getAllByText("Pinned plan")).toHaveLength(1)
    const mainList = screen.getByLabelText("Chat sessions")
    expect(within(mainList).queryByText("Pinned plan")).toBeNull()
    expect(within(mainList).getByText("Main plan")).toBeVisible()
  })

  it("hides the section entirely when nothing is pinned", () => {
    mocks.sessions = [chat({ id: "ses_a", title: "Alpha notes" })]
    renderSidebar()
    expect(screen.queryByTestId("sidebar-pinned-toggle")).toBeNull()
    expect(screen.queryByText("Pinned")).toBeNull()
  })

  it("keeps a pinned child grouped under its parent, out of the Pinned section", async () => {
    const user = userEvent.setup()
    mocks.sessions = [
      chat({ id: "ses_parent", title: "Parent plan", updated: 9 }),
      chat({ id: "ses_child", title: "Pinned child", updated: 8, pinned: true, parentID: "ses_parent" }),
    ]
    renderSidebar()

    expect(screen.queryByTestId("sidebar-pinned-list")).toBeNull()
    await user.click(screen.getByTestId("session-children-toggle"))
    expect(screen.getByTestId("session-child")).toHaveTextContent("Pinned child")
    expect(screen.getAllByText("Pinned child")).toHaveLength(1)
  })

  it("persists the collapsed state across remounts", async () => {
    const user = userEvent.setup()
    mocks.sessions = [chat({ id: "ses_pin", title: "Pinned plan", pinned: true })]
    const first = renderSidebar()
    const toggle = screen.getByTestId("sidebar-pinned-toggle")
    expect(toggle).toHaveAttribute("aria-expanded", "true")

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("sidebar-pinned-list")).not.toBeVisible()
    expect(window.localStorage.getItem("openchat.sidebar.pinnedCollapsed")).toBe("1")
    first.unmount()

    renderSidebar()
    expect(screen.getByTestId("sidebar-pinned-toggle")).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("sidebar-pinned-list")).not.toBeVisible()
  })
})

describe("sidebar archived chats", () => {
  it("hides archived chats from the sections but finds them in the filter with unarchive", async () => {
    const user = userEvent.setup()
    mocks.sessions = [
      chat({ id: "ses_old", title: "Old plan", archived: true, updated: 3 }),
      chat({ id: "ses_a", title: "Alpha notes", updated: 4 }),
    ]
    renderSidebar()

    expect(screen.queryByText("Old plan")).toBeNull()
    expect(screen.getByText("Alpha notes")).toBeVisible()

    await user.type(screen.getByLabelText("Filter chats by title"), "old")
    const searchRow = screen.getByTestId("session-search-row")
    expect(searchRow).toHaveAttribute(
      "aria-label",
      `Old plan Archived ${relativeTime(3, "en")}`,
    )
    // The archived badge is painted by the island; the host passes its i18n
    // text as a prop rather than rendering a DOM span.
    expect(
      runeRows.seen.find(
        (item) =>
          item.island === "openchat-session-search-row" && item.props.title === "Old plan",
      )?.props,
    ).toEqual({
      title: "Old plan",
      timeText: relativeTime(3, "en"),
      archivedBadgeText: "Archived",
      selected: false,
      seat: 35,
    })

    await user.click(screen.getByTestId("session-unarchive"))
    expect(mocks.setFlags).toHaveBeenCalledWith("ses_old", { archived: false })
  })

  it("shows the all-archived copy when every loaded chat is archived", () => {
    mocks.sessions = [chat({ id: "ses_old", title: "Old plan", archived: true })]
    renderSidebar()

    expect(screen.getByText("No active chats. Archived chats are in search.")).toBeVisible()
    expect(screen.queryByText("No chats yet.")).toBeNull()
    expect(screen.queryAllByTestId("session-item")).toHaveLength(0)
  })

  it("keeps the plain empty copy for a truly empty list", () => {
    mocks.sessions = []
    renderSidebar()

    expect(screen.getByText("No chats yet.")).toBeVisible()
  })
})
