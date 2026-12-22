import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SIDEBAR_COLLAPSED_STORAGE_KEY } from "../src/chat/sidebar-state"
import { AppShell } from "../src/components/AppShell"
import { I18nProvider } from "../src/i18n/provider"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Issue #207: at `lg` the sidebar collapses out of the layout, the choice is
 * remembered per browser, the profile moves to its foot, and focus never
 * stays on a control the collapse unmounted. Tailwind is not evaluated in
 * jsdom, so layout is pinned by DOM ownership and classes.
 */

const mocks = vi.hoisted(() => ({ info: vi.fn(), listCompanions: vi.fn() }))

vi.mock("../src/api/client", () => ({ api: mocks }))

vi.mock("../src/auth/provider", () => ({
  useAuthOrNull: () => null,
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    displayName: null,
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: [],
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: vi.fn(),
    setFlags: vi.fn(),
  }),
}))

beforeEach(() => {
  mocks.info.mockResolvedValue({})
  mocks.listCompanions.mockReset().mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Stubs the viewport: only the wide layout reports a match. */
function stubViewport(wide: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: wide && query.includes("min-width: 1024px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

function renderShell() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/"]}>
          <SurfaceProvider>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<p>main content</p>} />
              </Route>
            </Routes>
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("desktop sidebar collapse", () => {
  it("collapses at a wide viewport and remembers the choice across a remount", async () => {
    const user = userEvent.setup()
    stubViewport(true)
    const first = renderShell()

    await screen.findByTestId("new-chat")
    expect(document.getElementById("app-sidebar")).not.toBeNull()

    await user.click(screen.getByTestId("sidebar-collapse"))

    expect(document.getElementById("app-sidebar")).toBeNull()
    const toggle = screen.getByTestId("sidebar-collapse")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAccessibleName("Expand sidebar")
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("1")

    // A fresh mount is the reload: the stored choice is read back.
    first.unmount()
    renderShell()

    expect(screen.queryByTestId("new-chat")).toBeNull()
    expect(screen.getByTestId("sidebar-collapse")).toHaveAccessibleName("Expand sidebar")
  })

  it("moves focus to the toggle when the focused sidebar control disappears", async () => {
    stubViewport(true)
    renderShell()

    const newChat = await screen.findByTestId("new-chat")
    newChat.focus()
    expect(newChat).toHaveFocus()

    // fireEvent does not focus the toggle first, so the collapse happens while
    // focus still sits inside the sidebar - the case that must be handled.
    fireEvent.click(screen.getByTestId("sidebar-collapse"))

    await waitFor(() => expect(screen.getByTestId("sidebar-collapse")).toHaveFocus())
    expect(document.getElementById("app-sidebar")).toBeNull()
  })

  it("carries identity and account controls in the footer, not the brand row", async () => {
    stubViewport(true)
    renderShell()

    const footer = await screen.findByTestId("sidebar-footer")
    const identity = within(footer).getByTestId("sidebar-identity")
    expect(identity).toHaveTextContent("tester")
    expect(within(footer).getByTestId("locale-select")).toBeInTheDocument()
    expect(within(footer).getByTestId("theme-toggle")).toBeInTheDocument()
    expect(within(footer).getByRole("button", { name: "Sign out" })).toBeInTheDocument()

    const aside = document.getElementById("app-sidebar")
    expect(aside).not.toBeNull()
    expect(aside?.firstElementChild).not.toContainElement(identity)
  })

  it("leaves the main column as the only width taker when collapsed", async () => {
    stubViewport(true)
    renderShell()

    const content = screen.getByTestId("app-content")
    const drawer = screen.getByTestId("app-drawer")
    expect(content).toHaveClass("flex-1")
    expect(drawer).toContainElement(document.getElementById("app-sidebar"))

    fireEvent.click(screen.getByTestId("sidebar-collapse"))

    expect(drawer).toBeEmptyDOMElement()
    expect(content).toHaveClass("flex-1")
    expect(document.getElementById("main-content")).not.toBeNull()
  })

  it("keeps the sub-lg drawer working while the desktop sidebar is collapsed", async () => {
    const user = userEvent.setup()
    stubViewport(false)
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1")
    renderShell()

    expect(document.getElementById("app-sidebar")).toBeNull()

    await user.click(screen.getByTestId("sidebar-toggle"))

    expect(document.getElementById("app-sidebar")).not.toBeNull()
    expect(screen.getByRole("dialog", { name: "Chat sessions" })).toBeInTheDocument()
  })
})
