import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Navigate, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { protectedFrom } from "../src/App"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { I18nProvider } from "../src/i18n/provider"
import { AgentsSettings } from "../src/settings/AgentsSettings"
import { AppearanceSettings } from "../src/settings/AppearanceSettings"
import { ConnectorsSettings } from "../src/settings/ConnectorsSettings"
import { DataSettings } from "../src/settings/DataSettings"
import { ModelsSettings } from "../src/settings/ModelsSettings"
import { SettingsIndex } from "../src/settings/SettingsIndex"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"
import { CATALOGUE, MODELS } from "./model-fixtures"
import { restoreSettingsMedia, stubSettingsWide } from "./settings-media"

const SESSION = {
  id: "s1",
  title: "Exportable chat",
  directory: "/workspace",
  created: 1_700_000_000_000,
  updated: 1_700_000_000_000,
  pinned: false,
  archived: false,
  paused: false,
}

const MESSAGE = {
  id: "m1",
  sessionID: "s1",
  role: "user" as const,
  parts: [{ type: "text" as const, id: "p1", text: "hello export" }],
  created: 1_700_000_000_000,
  status: "complete" as const,
}

const mocks = vi.hoisted(() => ({
  info: vi.fn(),
  fallback: vi.fn(),
  models: vi.fn(),
  agents: vi.fn(),
  hostDefaultModel: vi.fn(),
  apps: vi.fn(),
  googleStatus: vi.fn(),
  listSessions: vi.fn(),
  listMessages: vi.fn(),
  agentInstructions: vi.fn(),
  putAgentInstructions: vi.fn(),
  memorySettings: vi.fn(),
  setMemorySettings: vi.fn(),
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
  saveBlob: vi.fn(),
}))

const completionControl = vi.hoisted(() => ({ throwOnSet: false }))

vi.mock("../src/chat/completion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/completion")>()
  return {
    ...actual,
    useCompletionOrNull: () => {
      const value = actual.useCompletionOrNull()
      if (!value || !completionControl.throwOnSet) return value
      return {
        ...value,
        setModel: () => {
          throw new Error("storage unavailable")
        },
        setAgent: () => {
          throw new Error("storage unavailable")
        },
      }
    },
  }
})

vi.mock("../src/api/client", () => ({ api: mocks }))
vi.mock("../src/artifacts/files", () => ({ saveBlob: mocks.saveBlob }))

function defaults() {
  mocks.info.mockResolvedValue({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    apps: { available: false },
    artifacts: { available: true },
  })
  mocks.fallback.mockResolvedValue({
    configured: false,
    invalid: false,
    chain: [],
    paidDailyCap: 0,
    paidTurnsToday: 0,
    turnsToday: 0,
  })
  mocks.models.mockResolvedValue(MODELS)
  mocks.agents.mockResolvedValue([
    { id: "build", name: "Build", description: "Builds things" },
    { id: "plan", name: "Plan" },
  ])
  mocks.hostDefaultModel.mockResolvedValue({ model: MODELS[0] })
  mocks.apps.mockResolvedValue({
    available: true,
    servers: [
      { name: "docs", title: "Docs", status: "connected" },
      { name: "mail", status: "needs_auth" },
    ],
    skills: [],
  })
  mocks.googleStatus.mockResolvedValue({ state: "disconnected", account: null, scopes: [] })
  mocks.listSessions.mockResolvedValue([SESSION])
  mocks.listMessages.mockResolvedValue([MESSAGE])
  mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
  mocks.putAgentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
  mocks.memorySettings.mockResolvedValue({ sharedMemory: true })
  mocks.setMemorySettings.mockResolvedValue({ sharedMemory: true })
  mocks.listRules.mockResolvedValue([])
}

function wrap(children: ReactNode, initialEntries: string[] = ["/settings"]) {
  return render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={initialEntries}>
            <CompletionProvider catalogue={CATALOGUE}>{children}</CompletionProvider>
          </MemoryRouter>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

/** The route tree `App.tsx` mounts, minus the shell providers. */
function wrapRoutes(initialEntries: string[] = ["/settings"]) {
  return wrap(
    <Routes>
      <Route path="/settings" element={<SettingsLayout />}>
        <Route index element={<SettingsIndex />} />
        <Route path="models" element={<ModelsSettings />} />
        <Route path="agents" element={<AgentsSettings />} />
        <Route path="appearance" element={<AppearanceSettings />} />
        <Route path="data" element={<DataSettings />} />
        <Route path="connectors" element={<ConnectorsSettings />} />
        <Route path="*" element={<Navigate to="/settings" replace />} />
      </Route>
    </Routes>,
    initialEntries,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  completionControl.throwOnSet = false
  for (const fn of Object.values(mocks)) fn.mockReset()
  defaults()
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
  restoreSettingsMedia()
})

describe("settings sub-navigation (#78)", () => {
  it("marks exactly the active section with aria-current", async () => {
    stubSettingsWide(true)
    wrapRoutes(["/settings/models"])
    await screen.findByTestId("settings-models")
    const links = screen.getAllByTestId("settings-nav-link")
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/settings",
      "/settings/models",
      "/settings/agents",
      "/settings/appearance",
      "/settings/notifications",
      "/settings/data",
      "/settings/connectors",
      "/settings/pets",
    ])
    const active = links.filter((link) => link.getAttribute("aria-current") === "page")
    expect(active).toHaveLength(1)
    expect(active[0]).toHaveAttribute("href", "/settings/models")
  })

  it("navigates by keyboard from the overview to a sub-view", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings"])
    // Below `lg` the index lives in the drawer: open it, then pick a section.
    await user.click(screen.getByTestId("settings-index-trigger"))
    const models = await screen.findByRole("link", { name: "Models" })
    models.focus()
    await user.keyboard("{Enter}")
    expect(await screen.findByTestId("settings-models")).toBeInTheDocument()
    expect(screen.queryByTestId("settings-drawer")).not.toBeInTheDocument()
    // Route-change focus: the sub-view heading receives focus on mount.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Models", level: 2 })).toHaveFocus(),
    )
    // Back to the overview: the back link unmounts with the sub-view, so
    // focus must land on the overview heading instead of dropping to body.
    await user.click(screen.getByRole("link", { name: "Back to settings" }))
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Server status", level: 2 })).toHaveFocus(),
    )
    await user.click(screen.getByTestId("settings-index-trigger"))
    const active = screen
      .getAllByTestId("settings-nav-link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(active).toHaveLength(1)
    expect(active[0]).toHaveAttribute("href", "/settings")
  })

  it("redirects the legacy /settings#custom-rules deep link to the agents seat", async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    wrapRoutes(["/settings#custom-rules"])
    expect(await screen.findByTestId("settings-agents")).toBeInTheDocument()
    await screen.findByTestId("rules-editor")
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    // Heading-focus scrolls too; the rules target is among the instances.
    expect(
      (scroll.mock.instances as Element[]).some((instance) => instance.id === "custom-rules"),
    ).toBe(true)
  })

  it("redirects an unknown sub-route to the overview instead of a blank layout", async () => {
    stubSettingsWide(true)
    wrapRoutes(["/settings/bogus"])
    expect(await screen.findByTestId("server-status")).toBeInTheDocument()
    const active = screen
      .getAllByTestId("settings-nav-link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(active).toHaveLength(1)
    expect(active[0]).toHaveAttribute("href", "/settings")
  })

  it("treats the trailing-slash legacy link like the canonical one", async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    function SearchProbe() {
      const location = useLocation()
      return <p data-testid="search-probe">{`search=${location.search}`}</p>
    }
    // Both spellings (canonical and trailing slash) normalize before the
    // comparison and preserve the search string through the redirect.
    for (const spelling of ["/settings?foo=1#custom-rules", "/settings/?foo=1#custom-rules"]) {
      const { unmount } = wrap(
        <Routes>
          <Route path="/settings" element={<SettingsLayout />}>
            <Route index element={<SettingsIndex />} />
            <Route
              path="agents"
              element={
                <>
                  <AgentsSettings />
                  <SearchProbe />
                </>
              }
            />
            <Route path="*" element={<Navigate to="/settings" replace />} />
          </Route>
        </Routes>,
        [spelling],
      )
      expect(await screen.findByTestId("settings-agents")).toBeInTheDocument()
      await screen.findByTestId("rules-editor")
      expect(screen.getByTestId("search-probe")).toHaveTextContent("search=?foo=1")
      unmount()
    }
    await waitFor(() => expect(scroll).toHaveBeenCalled())
  })

  it("scrolls to the rules editor on a direct /settings/agents#custom-rules link", async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    wrapRoutes(["/settings/agents#custom-rules"])
    await screen.findByTestId("rules-editor")
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    // Heading-focus scrolls too; the rules target is among the instances.
    expect(
      (scroll.mock.instances as Element[]).some((instance) => instance.id === "custom-rules"),
    ).toBe(true)
    // Hash-arrival focus: the rules heading owns focus, not the view h2
    // (which stays unfocused while the viewport scrolls to the rules).
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Custom rules", level: 4 })).toHaveFocus(),
    )
    expect(screen.getByRole("heading", { name: "Agents", level: 2 })).not.toHaveFocus()
  })
})

describe("connectors sub-view Google rows (#288)", () => {
  it("marks unsigned Google sidecars as needing auth, not Connected", async () => {
    mocks.apps.mockResolvedValue({
      available: true,
      servers: [
        { name: "openchat-gmail", title: "Gmail (Google)", status: "connected" },
        { name: "docs", title: "Docs", status: "connected" },
      ],
      skills: [],
    })
    mocks.googleStatus.mockResolvedValue({ state: "disconnected", account: null, scopes: [] })
    wrap(<ConnectorsSettings />)
    const note = await screen.findByTestId("connector-google-note")
    expect(note).toHaveTextContent("No Google sign-in yet")
    const rows = screen.getAllByTestId("connector-row")
    expect(rows[0]).toHaveTextContent("Needs auth")
    expect(rows[0]).not.toHaveTextContent("Connected")
    expect(rows[1]).toHaveTextContent("Connected")
  })
})

describe("login redirect target (#78)", () => {
  it("preserves pathname, search and hash for the post-login return", () => {
    expect(protectedFrom("/settings/models", "", "")).toBe("/settings/models")
    expect(protectedFrom("/settings", "", "#custom-rules")).toBe("/settings#custom-rules")
    expect(protectedFrom("/c/s1", "?x=1", "#m2")).toBe("/c/s1?x=1#m2")
  })
})

describe("agents sub-view and personalization seat", () => {
  it("lists agents and sets/clears the browser default agent", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings/agents"])
    const rows = await screen.findAllByTestId("agent-row")
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent("Builds things")

    // Browser-local copy in the button name, marker, and helper line.
    await user.click(
      screen.getByRole("button", { name: /Use as default agent on this browser Plan/ }),
    )
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      agent: "plan",
    })
    expect(screen.getByText(/This choice applies only in this browser/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId("agents-status")).toHaveFocus())
    expect(screen.getByTestId("agents-status")).toHaveTextContent(
      "Default agent on this browser set to Plan.",
    )
    // Clear: accessible name carries the agent name; focus settles on the
    // status region because the clear button unmounts on success.
    await user.click(
      screen.getByRole("button", { name: /Use the host default instead: Plan/ }),
    )
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      agent: null,
    })
    await waitFor(() => expect(screen.getByTestId("agents-status")).toHaveFocus())
    expect(screen.getByTestId("agents-status")).toHaveTextContent(
      "Default agent on this browser cleared.",
    )
  })

  it("restores focus to the clear button when clearing the browser agent default fails", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      COMPLETION_STORAGE_KEY,
      JSON.stringify({ model: null, variant: null, agent: "plan" }),
    )
    completionControl.throwOnSet = true
    wrapRoutes(["/settings/agents"])
    await screen.findAllByTestId("agent-row")
    const clear = screen.getByRole("button", { name: /Use the host default instead: Plan/ })
    await user.click(clear)
    await waitFor(() => expect(clear).toHaveFocus())
  })

  it("hosts the personalization editors at their new seat", async () => {
    wrapRoutes(["/settings/agents"])
    expect(await screen.findByTestId("instructions-editor")).toBeInTheDocument()
    expect(await screen.findByTestId("rules-editor")).toBeInTheDocument()
    // Coherent hierarchy: h2 view, h3 Personalization, h4 editors (no
    // flattened sibling h3s inside the section).
    const headings = within(screen.getByTestId("settings-agents")).getAllByRole("heading")
    expect(headings.map((heading) => heading.tagName)).toEqual(["H2", "H3", "H4", "H4", "H4"])
    expect(screen.getByRole("link", { name: /Pending approvals/ })).toHaveAttribute(
      "href",
      "/approvals",
    )
  })

  it("shows agents error and empty states", async () => {
    // Persistent (not Once): the instructions editor reads the same catalogue.
    mocks.agents.mockRejectedValue(new Error("offline"))
    const { unmount } = wrapRoutes(["/settings/agents"])
    expect(await screen.findByText("The agents could not be loaded.")).toBeInTheDocument()
    unmount()
    mocks.agents.mockResolvedValue([])
    wrapRoutes(["/settings/agents"])
    // The catalogue list and the instructions editor each report the empty
    // catalogue once, in distinct copy.
    expect(await screen.findByText("The host reports no agents.")).toBeInTheDocument()
    expect(await screen.findByText("No agents are available on this host.")).toBeInTheDocument()
  })
})
