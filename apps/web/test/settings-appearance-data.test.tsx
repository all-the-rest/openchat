import { readFileSync } from "node:fs"
import { join } from "node:path"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider } from "../src/chat/completion"
import { I18nProvider } from "../src/i18n/provider"
import { LOCALE_STORAGE_KEY } from "../src/i18n"
import { AppearanceSettings } from "../src/settings/AppearanceSettings"
import { ConnectorsSettings } from "../src/settings/ConnectorsSettings"
import { DataSettings } from "../src/settings/DataSettings"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { MotionProvider, MOTION_STORAGE_KEY } from "../src/theme/motion"
import { THEME_STORAGE_KEY, ThemeProvider } from "../src/theme/provider"
import { CATALOGUE } from "./model-fixtures"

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
  apps: vi.fn(),
  googleStatus: vi.fn(),
  listSessions: vi.fn(),
  listMessages: vi.fn(),
  saveBlob: vi.fn(),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({ api: mocks }))
vi.mock("../src/artifacts/files", () => ({ saveBlob: mocks.saveBlob }))

function defaults() {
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

function wrapRoutes(initialEntries: string[] = ["/settings"]) {
  return wrap(
    <Routes>
      <Route path="/settings" element={<SettingsLayout />}>
        <Route path="appearance" element={<AppearanceSettings />} />
        <Route path="data" element={<DataSettings />} />
        <Route path="connectors" element={<ConnectorsSettings />} />
      </Route>
    </Routes>,
    initialEntries,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  for (const fn of Object.values(mocks)) fn.mockReset()
  defaults()
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("appearance sub-view", () => {
  it("persists theme (system/light/dark) and language through the existing mechanisms", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings/appearance"])
    await screen.findByTestId("settings-appearance")

    await user.click(screen.getByTestId("theme-setting-light"))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light")
    expect(document.documentElement.dataset.theme).toBe("openchat-light")

    await user.click(screen.getByTestId("theme-setting-system"))
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system")

    await user.click(screen.getByTestId("language-setting-de"))
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("de")
    expect(document.documentElement.lang).toBe("de")
  })

  it("reduced-motion toggle sets the root attribute, persists, and the stylesheet collapses durations", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings/appearance"])
    await screen.findByTestId("settings-appearance")

    // Self-describing options and hint linkage (label/#describedby).
    const motionGroup = screen.getByRole("radiogroup", { name: "Motion" })
    expect(
      within(motionGroup)
        .getAllByRole("radio")
        .map((radio) => radio.closest("label")?.textContent),
    ).toEqual(["Auto (follow system)", "Reduced motion", "Full motion"])
    expect(motionGroup.getAttribute("aria-describedby")).toBe(
      screen.getByTestId("motion-hint").id,
    )
    expect(screen.getByTestId("motion-hint").id).not.toBe("")

    await user.click(screen.getByTestId("motion-setting-reduce"))
    expect(window.localStorage.getItem(MOTION_STORAGE_KEY)).toBe("reduce")
    expect(document.documentElement.dataset.motion).toBe("reduced")
    expect(screen.getByTestId("motion-hint")).toHaveTextContent(/Reduced motion is on/)

    await user.click(screen.getByTestId("motion-setting-no-preference"))
    expect(document.documentElement.dataset.motion).toBe("full")
    expect(screen.getByTestId("motion-hint")).toHaveTextContent(/Reduced motion is off/)

    // The measurable half of the mechanism (computed durations are pinned in
    // the Playwright harness): the attribute rule collapses every duration.
    const css = readFileSync(join(process.cwd(), "src/styles.css"), "utf8")
    expect(css).toContain(':root[data-motion="reduced"]')
    expect(css).toMatch(/\[data-motion="reduced"\][^{]*\{[^}]*transition-duration: 0\.01ms !important/)
    // Explicit Full overrides the OS media query (verifier H1).
    expect(css).toContain(':root:not([data-motion="full"])')
  })
})

describe("data sub-view", () => {
  it("exports one session through the existing Markdown builder", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings/data"])
    expect(await screen.findByTestId("data-session-row")).toHaveTextContent("Exportable chat")
    // Label-in-name: accessible name contains the visible "Download chat"
    // verbatim plus the chat title context.
    const button = screen.getByRole("button", { name: "Download chat: Exportable chat" })
    expect(button).toHaveTextContent("Download chat")
    await user.click(button)
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    const blob = mocks.saveBlob.mock.calls[0]![0] as Blob
    expect(await blob.text()).toContain("# Exportable chat")
    expect(await blob.text()).toContain("hello export")
    // Same slug filename the chat menu uses (chatFilename), not a fixed name.
    expect(mocks.saveBlob.mock.calls[0]![1]).toBe("exportable-chat.md")
    expect(await screen.findByText("Export downloaded.")).toBeInTheDocument()
    // Focus lifecycle: settle returns displaced-only to the re-enabled
    // invoker; busy state is aria-busy, label unchanged.
    await waitFor(() => expect(button).toHaveFocus())
    expect(button).not.toHaveAttribute("aria-busy", "true")
  })

  it("exports all chats as one document and reports a failed aggregate honestly", async () => {
    const user = userEvent.setup()
    wrapRoutes(["/settings/data"])
    await screen.findByTestId("data-session-row")
    // Honest scope: "all listed chats" (the server list), not unbounded all.
    const exportAll = screen.getByRole("button", { name: "Export all listed chats" })
    await user.click(exportAll)
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    expect(mocks.saveBlob.mock.calls[0]![1]).toBe("openchat-export-all.md")
    await waitFor(() => expect(exportAll).toHaveFocus())

    mocks.listMessages.mockRejectedValueOnce(new Error("offline"))
    await user.click(exportAll)
    expect(await screen.findByRole("alert")).toHaveTextContent("The export could not be created.")
    // No partial download was saved for the failed aggregate.
    expect(mocks.saveBlob).toHaveBeenCalledTimes(1)
    // Failure settle also returns focus displaced-only to the invoker.
    await waitFor(() => expect(exportAll).toHaveFocus())
  })

  it("announces preparation mid-flight and never steals focus placed elsewhere (#78 mini round)", async () => {
    const user = userEvent.setup()
    let resolveMessages: (value: typeof MESSAGE[]) => void = () => {}
    mocks.listMessages.mockReturnValueOnce(
      new Promise<typeof MESSAGE[]>((resolve) => {
        resolveMessages = resolve
      }),
    )
    wrap(
      <>
        <button type="button" data-testid="elsewhere">
          Elsewhere
        </button>
        <DataSettings />
      </>,
    )
    await screen.findByTestId("data-session-row")
    const exportAll = screen.getByTestId("data-export-all")
    await user.click(exportAll)
    // Mid-flight: parked on the status region, which announces preparation
    // (not silent), and the button carries aria-busy with its label intact.
    await waitFor(() => expect(screen.getByTestId("data-status")).toHaveFocus())
    expect(screen.getByTestId("data-status")).toHaveTextContent("Preparing export…")
    expect(exportAll).toHaveAttribute("aria-busy", "true")
    expect(exportAll).toHaveTextContent("Export all listed chats")
    // The user tabs/clicks away mid-flight; the settle must not steal it back.
    await user.click(screen.getByTestId("elsewhere"))
    expect(screen.getByTestId("elsewhere")).toHaveFocus()
    await act(async () => {
      resolveMessages([MESSAGE])
    })
    expect(await screen.findByText("Export downloaded.")).toBeInTheDocument()
    expect(screen.getByTestId("elsewhere")).toHaveFocus()
    expect(exportAll).not.toHaveFocus()
  })

  it("shows empty and error states", async () => {
    mocks.listSessions.mockResolvedValueOnce([])
    const { unmount } = wrapRoutes(["/settings/data"])
    expect(await screen.findByText("No chats to export yet.")).toBeInTheDocument()
    unmount()
    mocks.listSessions.mockRejectedValueOnce(new Error("offline"))
    wrapRoutes(["/settings/data"])
    expect(await screen.findByText("The chats could not be loaded.")).toBeInTheDocument()
  })
})

describe("connectors sub-view", () => {
  it("summarizes servers read-only and links to /apps for actions", async () => {
    wrapRoutes(["/settings/connectors"])
    const rows = await screen.findAllByTestId("connector-row")
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent("Docs")
    expect(rows[0]).toHaveTextContent("Connected")
    expect(rows[1]).toHaveTextContent("Needs auth")
    expect(screen.getByRole("link", { name: /Open Apps/ })).toHaveAttribute("href", "/apps")
    // No connect/disconnect affordance is duplicated here.
    expect(screen.queryByRole("button", { name: /Connect|Disconnect/ })).toBeNull()
  })

  it("shows the unavailable state without a dead /apps link", async () => {
    mocks.apps.mockResolvedValueOnce({ available: false, servers: [], skills: [] })
    wrapRoutes(["/settings/connectors"])
    expect(
      await screen.findByText("Apps are not available in this deployment."),
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /Open Apps/ })).toBeNull()
  })

  it("renders the localized label for an unknown host status instead of the raw token", async () => {
    mocks.apps.mockResolvedValueOnce({
      available: true,
      servers: [{ name: "odd", status: "mystery" }],
      skills: [],
    })
    wrapRoutes(["/settings/connectors"])
    const row = await screen.findByTestId("connector-row")
    expect(row).toHaveTextContent("Unknown status")
    expect(row).not.toHaveTextContent("mystery")
  })

  it("shows an error state with retry", async () => {
    const user = userEvent.setup()
    mocks.apps.mockRejectedValueOnce(new Error("offline"))
    wrapRoutes(["/settings/connectors"])
    expect(await screen.findByText("Apps could not be loaded.")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findAllByTestId("connector-row")).not.toHaveLength(0)
    // Retry succeeded (Retry unmounted): focus settles to the heading.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Connectors", level: 2 })).toHaveFocus(),
    )
  })

  it("marks unsigned Google sidecars as needing auth, not Connected (#288)", async () => {
    mocks.apps.mockResolvedValueOnce({
      available: true,
      servers: [
        { name: "openchat-gmail", title: "Gmail (Google)", status: "connected" },
        { name: "docs", title: "Docs", status: "connected" },
      ],
      skills: [],
    })
    wrapRoutes(["/settings/connectors"])
    const rows = await screen.findAllByTestId("connector-row")
    expect(await screen.findByTestId("connector-google-note")).toHaveTextContent(
      "No Google sign-in yet",
    )
    expect(rows[0]).toHaveTextContent("Needs auth")
    expect(rows[0]).not.toHaveTextContent("Connected")
    expect(rows[1]).toHaveTextContent("Connected")
  })
})
