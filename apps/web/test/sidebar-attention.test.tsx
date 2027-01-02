import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { parseAttention } from "../src/chat/useSessionAttention"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({ request: vi.fn(), unread: false, revision: 1, includeArchives: false }))
vi.mock("../src/api/transport", async (original) => ({
  ...await original<typeof import("../src/api/transport")>(), request: mocks.request,
}))
vi.mock("../src/auth/provider", () => ({ useAuth: () => ({ status: "authenticated", user: "tester", signOut: vi.fn() }) }))
vi.mock("../src/chat/sessions", () => ({ useSessions: () => ({
  sessions: [
    { id: "alpha", title: "Alpha notes", directory: "/w", created: 1, updated: 2, pinned: false, archived: false, paused: false },
    { id: "beta", title: "Beta plan", directory: "/w", created: 1, updated: 1, pinned: false, archived: false, paused: false },
    ...(mocks.includeArchives ? [
      { id: "pinned", title: "Inbox pinned", directory: "/w", created: 1, updated: 3, pinned: true, archived: false, paused: false },
      { id: "archived", title: "Inbox archived", directory: "/w", created: 1, updated: 4, pinned: false, archived: true, paused: false },
      { id: "archived-pinned", title: "Inbox archived pinned", directory: "/w", created: 1, updated: 5, pinned: true, archived: true, paused: false },
    ] : []),
  ], loading: false, failed: false, refresh: vi.fn(), create: vi.fn(),
}) }))

function renderSidebar(initialPath = "/") {
  return render(<ThemeProvider initialTheme="dark"><I18nProvider initialLocale="en">
    <MemoryRouter initialEntries={[initialPath]}><SessionSidebar /></MemoryRouter>
  </I18nProvider></ThemeProvider>)
}
function snapshot() {
  return { sessions: [
    { sessionID: "alpha", generation: "fixture", revision: mocks.revision, unread: mocks.unread },
    { sessionID: "beta", generation: "fixture", revision: 1, unread: false },
    ...(mocks.includeArchives ? ["pinned", "archived", "archived-pinned"].map(sessionID => ({
      sessionID, generation: "fixture", revision: 1, unread: true,
    })) : []),
  ] }
}
beforeEach(() => {
  window.localStorage.clear()
  mocks.unread = false
  mocks.includeArchives = false
  mocks.revision = 1
  mocks.request.mockReset()
  mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/api/session-attention") return snapshot()
    if (path === "/api/sessions/alpha/attention") {
      expect(init?.method).toBe("PATCH")
      expect(JSON.parse(String(init?.body))).toEqual({ action: mocks.unread ? "read" : "unread", generation: "fixture", revision: mocks.revision })
      mocks.unread = !mocks.unread
      mocks.revision++
      return undefined
    }
    return []
  })
})

describe("session attention", () => {
  it("only accepts authoritative complete distinct entries", () => {
    expect(parseAttention(snapshot()).get("alpha")).toEqual({ generation: "fixture", revision: 1, unread: false })
    const invalid = { ...snapshot().sessions[0], revision: 1.5 }
    expect(() => parseAttention({ sessions: [invalid] })).toThrow()
    expect(() => parseAttention({ sessions: [snapshot().sessions[0], snapshot().sessions[0]] })).toThrow()
  })

  it("sets unread, filters and acknowledges only after authoritative refresh", async () => {
    const user = userEvent.setup()
    const first = renderSidebar()
    await screen.findByTestId("session-unread-filter")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByRole("menuitem", { name: "Mark as unread" }))
    await screen.findByRole("link", { name: "Alpha notes Unread" })
    first.unmount()

    renderSidebar()
    await screen.findByRole("link", { name: "Alpha notes Unread" })
    await user.click(screen.getByTestId("session-unread-filter"))
    expect(screen.queryByText("Beta plan")).toBeNull()
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByRole("menuitem", { name: "Mark as read" }))
    await waitFor(() => expect(screen.queryByText("Alpha notes")).toBeNull())
    await user.click(screen.getByTestId("session-unread-filter"))
    await screen.findByText("Alpha notes")
    expect(screen.queryByText("Unread")).toBeNull()
    expect(mocks.request.mock.calls.filter(([path]) => path === "/api/sessions/alpha/attention")).toHaveLength(2)
  })

  it("keeps archives out of the unread inbox without losing their attention state or duplicating pinned chats", async () => {
    const user = userEvent.setup()
    mocks.includeArchives = true
    mocks.unread = true
    renderSidebar()
    const unreadFilter = await screen.findByTestId("session-unread-filter")
    const search = screen.getByTestId("session-filter")
    await user.click(unreadFilter)
    expect(screen.getAllByRole("link", { name: "Inbox pinned Unread" })).toHaveLength(1)
    expect(screen.getByRole("link", { name: "Alpha notes Unread" })).toBeVisible()
    expect(screen.queryByText("Inbox archived")).toBeNull()
    expect(screen.queryByText("Inbox archived pinned")).toBeNull()
    await user.type(search, "Inbox")
    expect(screen.getAllByRole("link", { name: "Inbox pinned Unread" })).toHaveLength(1)
    expect(screen.queryByText("Alpha notes")).toBeNull()
    expect(screen.queryByText("Inbox archived")).toBeNull()
    expect(screen.queryByText("Inbox archived pinned")).toBeNull()
    await user.click(unreadFilter)
    for (const title of ["Inbox archived", "Inbox archived pinned"]) {
      expect(screen.getByRole("link", { name: `${title} Unread` })).toBeVisible()
    }
    expect(screen.getAllByTestId("session-archived-badge")).toHaveLength(2)
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith("/attention"))).toHaveLength(0)
  })

  it("keeps a current chat manually unread until navigating away and deliberately reopening it", async () => {
    const user = userEvent.setup()
    renderSidebar("/c/alpha")
    await screen.findByTestId("session-unread-filter")
    await user.click(screen.getByRole("button", { name: "Chat actions for Alpha notes" }))
    await user.click(screen.getByRole("menuitem", { name: "Mark as unread" }))
    const unreadLink = await screen.findByRole("link", { name: "Alpha notes Unread" })
    await user.click(unreadLink)
    expect(unreadLink).toHaveAttribute("aria-current", "page")
    expect(mocks.unread).toBe(true)
    await user.click(screen.getByRole("link", { name: /^Beta plan/ }))
    expect(mocks.unread).toBe(true)
    await user.click(unreadLink)
    await waitFor(() => expect(unreadLink).not.toHaveAccessibleName(/Unread$/))
    expect(unreadLink).toHaveAccessibleName(/^Alpha notes/)
    expect(mocks.request.mock.calls.filter(([path]) => path === "/api/sessions/alpha/attention")
      .map(([, init]) => JSON.parse(init.body))).toEqual([
        { action: "unread", generation: "fixture", revision: 1 },
        { action: "read", generation: "fixture", revision: 2 },
      ])
  })

  it("does not clear a newer completion after the observed reopen revision conflicts", async () => {
    const user = userEvent.setup()
    mocks.unread = true
    mocks.request.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/api/session-attention") return snapshot()
      if (path === "/api/sessions/alpha/attention") {
        expect(JSON.parse(String(init?.body))).toEqual({ action: "read", generation: "fixture", revision: 1 })
        mocks.revision = 2 // newer ordinary completion arrived before the read
        throw new Error("Revision conflict")
      }
      return []
    })
    renderSidebar("/c/beta")
    const unreadLink = await screen.findByRole("link", { name: "Alpha notes Unread" })
    await user.click(unreadLink)
    await waitFor(() => expect(mocks.request.mock.calls.filter(([path]) => path === "/api/session-attention")).toHaveLength(2))
    expect(unreadLink).toHaveAccessibleName("Alpha notes Unread")
    expect(unreadLink).toHaveAttribute("aria-current", "page")
    expect(mocks.request.mock.calls.filter(([path]) => path === "/api/sessions/alpha/attention")
      .map(([, init]) => JSON.parse(init.body))).toEqual([{ action: "read", generation: "fixture", revision: 1 }])
    expect(mocks.unread).toBe(true)
  })

  it("keeps baseline history usable when the host does not provide attention", async () => {
    mocks.request.mockImplementation(async () => { throw new Error("Unavailable") })
    renderSidebar()
    await screen.findByText("Alpha notes")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledWith("/api/session-attention"))
    expect(screen.queryByTestId("session-unread-filter")).toBeNull()
    expect(screen.queryByTestId("session-row-attention")).toBeNull()
  })
})
