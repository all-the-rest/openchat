import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Issue #209: history, pinned, search-hit and child rows are one line -
 * truncated title plus a non-shrinking trailing slot - never a column stack.
 * Tailwind is not evaluated in jsdom, so the declarations are pinned here;
 * the real heights are measured by the mobile E2E suite.
 */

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

/** A row is one line: no column stack, vertically centred. */
function expectOneLine(row: HTMLElement) {
  expect(row.className).not.toMatch(/\bflex-col\b/)
  expect(row.className).toMatch(/\bitems-center\b/)
  expect(row.className).toContain("min-h-[35px]")
  expect(row.className).toMatch(/\bpointer-coarse:min-h-11\b/)
}

/** The title truncates; the trailing slot never shrinks away. */
function expectTitleAndTrailingSlot(row: HTMLElement, title: string) {
  expect(within(row).getByText(title).className).toMatch(/\btruncate\b/)
  const trailing = row.lastElementChild as HTMLElement
  expect(trailing.className).toMatch(/\bshrink-0\b/)
  expect(trailing.className).toMatch(/\btext-muted\b/)
}

describe("compact sidebar rows", () => {
  it("renders history rows on one line", () => {
    mocks.sessions = [chat({ id: "ses_a", title: "Alpha notes" })]
    renderSidebar()

    const row = screen.getByTestId("session-item")
    expectOneLine(row)
    expectTitleAndTrailingSlot(row, "Alpha notes")
  })

  it("renders pinned rows on one line", () => {
    mocks.sessions = [chat({ id: "ses_pin", title: "Pinned plan", pinned: true })]
    renderSidebar()

    const pinned = screen.getByTestId("sidebar-pinned-list")
    const row = within(pinned).getByTestId("session-item")
    expectOneLine(row)
    expectTitleAndTrailingSlot(row, "Pinned plan")
  })

  it("keeps search hits on one line with their archived marker", async () => {
    const user = userEvent.setup()
    mocks.sessions = [chat({ id: "ses_old", title: "Old plan", archived: true })]
    renderSidebar()

    await user.type(screen.getByLabelText("Filter chats by title"), "old")

    const row = screen.getByTestId("session-search-row")
    expectOneLine(within(row).getByTestId("session-item"))
    expectTitleAndTrailingSlot(within(row).getByTestId("session-item"), "Old plan")
    expect(within(row).getByTestId("session-archived-badge")).toBeVisible()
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
    expect(within(row).getByText("Agent: check the figures").className).toMatch(/\btruncate\b/)
    expect(within(row).getByText("Agent")).toBeVisible()
  })
})
