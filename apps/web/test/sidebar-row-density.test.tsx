import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { EXPANDED_SESSIONS_STORAGE_KEY } from "../src/chat/session-groups"
import { I18nProvider } from "../src/i18n/provider"
import { relativeTime } from "../src/lib/format"
import { ThemeProvider } from "../src/theme/provider"
import { runeRows } from "./rune-session-row-mock"

/**
 * Issue #209: history, pinned, search-hit and child rows are one line -
 * truncated title plus a non-shrinking trailing slot - never a column stack.
 * Tailwind is not evaluated in jsdom, so the declarations are pinned here;
 * the real heights are measured by the mobile E2E suite. Since #261 the
 * read-only content of top-level, child and search-hit rows is a Rune island
 * (`openchat-session-row-label` / `openchat-session-search-row`); the host
 * keeps the NavLink, ids, toggle, unarchive action and menu.
 */

vi.mock("../src/rune/RuneSurface", async () => {
  const { SessionRowSurfaceMock } = await import("./rune-session-row-mock")
  return { RuneSurface: SessionRowSurfaceMock }
})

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
}))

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
    setFlags: vi.fn(),
  }),
}))

beforeEach(() => {
  mocks.sessions = []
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

/** A row is one line: no column stack, vertically centred, focus ring on host. */
function expectOneLine(row: HTMLElement) {
  expect(row.className).not.toMatch(/\bflex-col\b/)
  expect(row.className).toMatch(/\bitems-center\b/)
  expect(row.className).toContain("min-h-[35px]")
  expect(row.className).toMatch(/\bpointer-coarse:min-h-11\b/)
  expect(row.className).toMatch(/\bfocus-visible:outline-focus-ring\b/)
}

/** The island name, seat class and exact props for one row's label. */
function expectIsland(
  row: HTMLElement,
  expected: {
    title: string
    timeText: string
    orphanBadgeText: string | null
    selected: boolean
  },
) {
  // The island paints the row background and text colours now; the host keeps
  // an accessible name before wasm mounts and when the runtime is unavailable.
  expect(row.className).not.toMatch(/\bbg-selected\b|\bbg-hover\b|\btext-secondary\b/)
  expect(row).toHaveAttribute(
    "aria-label",
    [expected.orphanBadgeText, expected.title, expected.timeText].filter(Boolean).join(" "),
  )
  const surface = within(row).getByTestId("rune-surface")
  // The host aria-label is the sole accessible representation; hide the island
  // mirror from the a11y tree so screen readers do not read its text twice.
  expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
  expect(surface).toHaveAttribute("data-rune-island", "openchat-session-row-label")
  expect(surface.className).toContain("h-[var(--session-row-seat)]")
  expect(surface.className).toContain("w-full")
  expect(within(surface).getByTestId("session-row-title")).toHaveTextContent(expected.title)
  expect(within(surface).getByTestId("session-row-time")).toHaveTextContent(expected.timeText)
  const entry = runeRows.seen.findLast(
    (item) => item.island === "openchat-session-row-label" && item.props.title === expected.title,
  )
  expect(entry).toBeDefined()
  expect(entry?.props).toEqual({ ...expected, seat: 35 })
  expect(entry?.className).toBe("h-[var(--session-row-seat)] w-full")
}

/** The search-hit island, seat class and exact props for one row. */
function expectSearchIsland(
  row: HTMLElement,
  expected: {
    title: string
    timeText: string
    archivedBadgeText: string | null
    selected: boolean
  },
) {
  // The island paints the row background and text colours; the host keeps the
  // accessible name and the focus-visible:bg-hover tint before wasm mounts.
  expect(row.className).not.toMatch(/\bbg-selected\b|\bhover:bg-hover\b|\btext-secondary\b|\btext-muted\b/)
  expect(row.className).toContain("focus-visible:bg-hover")
  expect(row).toHaveAttribute(
    "aria-label",
    [expected.title, expected.archivedBadgeText, expected.timeText].filter(Boolean).join(" "),
  )
  const surface = within(row).getByTestId("rune-surface")
  expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
  expect(surface).toHaveAttribute("data-rune-island", "openchat-session-search-row")
  expect(surface.className).toBe("h-[var(--search-row-seat)] w-full")
  const entry = runeRows.seen.findLast(
    (item) => item.island === "openchat-session-search-row" && item.props.title === expected.title,
  )
  expect(entry).toBeDefined()
  expect(entry?.props).toEqual({ ...expected, seat: 35 })
}

describe("compact sidebar rows", () => {
  it("renders history rows on one line with the island label", () => {
    mocks.sessions = [chat({ id: "ses_a", title: "Alpha notes" })]
    renderSidebar()

    const row = screen.getByTestId("session-item")
    expectOneLine(row)
    expect(row).toHaveAttribute("data-session-id", "ses_a")
    expectIsland(row, {
      title: "Alpha notes",
      timeText: relativeTime(2, "en"),
      orphanBadgeText: null,
      selected: false,
    })
  })

  it("renders pinned rows on one line with the island label", () => {
    mocks.sessions = [chat({ id: "ses_pin", title: "Pinned plan", pinned: true })]
    renderSidebar()

    const pinned = screen.getByTestId("sidebar-pinned-list")
    const row = within(pinned).getByTestId("session-item")
    expectOneLine(row)
    expect(row).toHaveAttribute("data-session-id", "ses_pin")
    expectIsland(row, {
      title: "Pinned plan",
      timeText: relativeTime(2, "en"),
      orphanBadgeText: null,
      selected: false,
    })
  })

  it("keeps search hits on one line with their archived marker", async () => {
    const user = userEvent.setup()
    mocks.sessions = [chat({ id: "ses_old", title: "Old plan", archived: true })]
    renderSidebar()

    await user.type(screen.getByLabelText("Filter chats by title"), "old")

    const row = screen.getByTestId("session-search-row")
    expectOneLine(row)
    expect(row).toHaveAttribute("data-session-id", "ses_old")
    expectSearchIsland(row, {
      title: "Old plan",
      timeText: relativeTime(2, "en"),
      archivedBadgeText: "Archived",
      selected: false,
    })
    expect(within(row.parentElement!).getByTestId("session-unarchive")).toBeVisible()
  })

  it("renders expanded child rows on one line with the agent marker", async () => {
    const user = userEvent.setup()
    mocks.sessions = [
      chat({ id: "ses_parent", title: "Quarterly report review" }),
      chat({ id: "ses_child", title: "Agent: check the figures", parentID: "ses_parent" }),
    ]
    renderSidebar()

    await user.click(screen.getByTestId("session-children-toggle"))

    const row = screen.getByTestId("session-child")
    expectOneLine(row)
    expect(row).toHaveAttribute("data-session-id", "ses_child")
    expectIsland(row, {
      title: "Agent: check the figures",
      timeText: `in Quarterly report review · ${relativeTime(2, "en")}`,
      orphanBadgeText: "Agent",
      selected: false,
    })
    expect(within(row).getByTestId("session-orphan-badge")).toBeVisible()
  })

  it("passes the active state to the island and keeps unique session ids on the host", () => {
    mocks.sessions = [
      chat({ id: "ses_a", title: "Alpha notes" }),
      chat({ id: "ses_b", title: "Beta plan" }),
    ]
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={["/c/ses_b"]}>
            <SessionSidebar />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )

    const [alpha, beta] = screen.getAllByTestId("session-item")
    expect([alpha, beta].map((row) => row?.getAttribute("data-session-id"))).toEqual([
      "ses_a",
      "ses_b",
    ])
    expectIsland(alpha!, {
      title: "Alpha notes",
      timeText: relativeTime(2, "en"),
      orphanBadgeText: null,
      selected: false,
    })
    expectIsland(beta!, {
      title: "Beta plan",
      timeText: relativeTime(2, "en"),
      orphanBadgeText: null,
      selected: true,
    })
    expect(beta).toHaveAttribute("aria-current", "page")
  })

  it("keeps a child row selected on a deep message link", () => {
    window.localStorage.setItem(EXPANDED_SESSIONS_STORAGE_KEY, JSON.stringify(["ses_parent"]))
    mocks.sessions = [
      chat({ id: "ses_parent", title: "Quarterly report review" }),
      chat({ id: "ses_child", title: "Agent: check the figures", parentID: "ses_parent" }),
    ]
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={["/c/ses_child/msg_1"]}>
            <SessionSidebar />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )

    const child = screen.getByTestId("session-child")
    expect(child).toHaveAttribute("aria-current", "page")
    expectIsland(child, {
      title: "Agent: check the figures",
      timeText: `in Quarterly report review · ${relativeTime(2, "en")}`,
      orphanBadgeText: "Agent",
      selected: true,
    })
    expect(screen.getByTestId("session-item")).not.toHaveAttribute("aria-current")
  })
})
