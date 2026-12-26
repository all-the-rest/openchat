import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { SERVER_STATUS_ROWS_SEAT, SettingsIndex } from "../src/settings/SettingsIndex"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { restoreSettingsMedia, stubSettingsWide } from "./settings-media"

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible `<dl>` fallback (and section/heading/focus) under the overlay.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const apiMocks = vi.hoisted(() => ({
  info: vi.fn(),
  fallback: vi.fn(),
  me: vi.fn(async () => ({ user: "owner", role: null, authMode: "password" })),
}))

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))

vi.mock("../src/api/client", () => ({
  ApiError: class ApiError extends Error {
    status?: number
    code?: string
    isUnauthorized = false
  },
  api: apiMocks,
}))

function fakeInfo(overrides: Record<string, unknown> = {}) {
  return {
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    apps: { available: false },
    artifacts: { available: true },
    ...overrides,
  }
}

function renderIndex(locale: "en" | "de" = "en") {
  seen.length = 0
  return render(
    <I18nProvider initialLocale={locale}>
      <SettingsIndex />
    </I18nProvider>,
  )
}

/** Stand-in for a detail view: only its own title matters to the shell. */
function Probe({ title }: { title: string }) {
  return <h2 tabIndex={-1}>{title}</h2>
}

function wrapRoutes(initialEntries: string[] = ["/settings"], locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/settings" element={<SettingsLayout />}>
            <Route index element={<Probe title="Overview page" />} />
            <Route path="models" element={<Probe title="Models page" />} />
            <Route path="appearance" element={<Probe title="Appearance page" />} />
            <Route path="data" element={<Probe title="Data page" />} />
            <Route path="connectors" element={<Probe title="Connectors page" />} />
            <Route path="pets" element={<Probe title="Pets page" />} />
            <Route path="notifications" element={<Probe title="Notifications page" />} />
            <Route path="*" element={<Navigate to="/settings" replace />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function linkLabels(): string[] {
  return screen.getAllByTestId("settings-nav-link").map((link) => link.textContent ?? "")
}

function groupOrder(): string[] {
  return Array.from(
    screen
      .getByTestId("settings-nav-list")
      .querySelectorAll("[data-testid^='settings-group-']"),
  ).map((element) => element.getAttribute("data-testid") ?? "")
}

beforeEach(() => {
  seen.length = 0
  apiMocks.info.mockResolvedValue(fakeInfo())
  apiMocks.fallback.mockResolvedValue({
    configured: false,
    invalid: false,
    chain: [],
    paidDailyCap: 0,
    paidTurnsToday: 0,
    turnsToday: 0,
  })
})

afterEach(() => {
  restoreSettingsMedia()
})

describe("settings index (#214)", () => {
  it("groups entries by concern under plain headings, in order", () => {
    stubSettingsWide(true)
    wrapRoutes()

    expect(groupOrder()).toEqual([
      "settings-group-identity",
      "settings-group-appBehaviour",
      "settings-group-dataPrivacy",
      "settings-group-integrations",
      "settings-group-companion",
    ])
    // The accounts entry is admin-only and absent without a management role.
    expect(screen.queryByTestId("settings-group-administration")).not.toBeInTheDocument()

    const identity = screen.getByTestId("settings-group-identity")
    expect(within(identity).getByRole("heading", { level: 2 })).toBeInTheDocument()
    expect(linkLabels()).toContain("Overview")
    expect(
      within(screen.getByTestId("settings-group-appBehaviour")).getAllByTestId(
        "settings-nav-link",
      ),
    ).toHaveLength(4)
    // Desktop renders the index inline; the drawer trigger exists only below `lg`.
    expect(screen.queryByTestId("settings-index-trigger")).not.toBeInTheDocument()
  })

  it("filters by the localized label, case-insensitively, and restores on clear", async () => {
    stubSettingsWide(true)
    const user = userEvent.setup()
    wrapRoutes()

    expect(linkLabels()).toHaveLength(8)
    const search = screen.getByTestId("settings-search")

    fireEvent.change(search, { target: { value: "APPEAR" } })
    expect(linkLabels()).toEqual(["Appearance"])
    // Empty groups disappear instead of leaving a bare heading.
    expect(screen.queryByTestId("settings-group-identity")).not.toBeInTheDocument()
    expect(screen.getByTestId("settings-group-appBehaviour")).toBeInTheDocument()

    fireEvent.change(search, { target: { value: "zzz" } })
    expect(screen.queryAllByTestId("settings-nav-link")).toHaveLength(0)
    expect(screen.getByTestId("settings-search-empty")).toBeInTheDocument()

    await user.clear(search)
    expect(linkLabels()).toHaveLength(8)
    expect(groupOrder()).toHaveLength(5)
  })

  it("filters by the active locale's labels", () => {
    stubSettingsWide(true)
    wrapRoutes(["/settings"], "de")
    fireEvent.change(screen.getByTestId("settings-search"), {
      target: { value: "AUSSEH" },
    })
    expect(linkLabels()).toEqual(["Aussehen"])
  })

  it("keeps Tab inside the open drawer", async () => {
    const user = userEvent.setup()
    wrapRoutes()
    await user.click(screen.getByTestId("settings-index-trigger"))
    const panel = screen.getByTestId("settings-drawer-panel")
    const links = within(panel).getAllByTestId("settings-nav-link")
    links[links.length - 1]?.focus()
    await user.tab()
    expect(within(panel).getByTestId("settings-drawer-close")).toHaveFocus()
  })

  it("keeps the selected row style for the active entry at both widths", async () => {
    stubSettingsWide(true)
    const desktop = wrapRoutes(["/settings/models"])
    const desktopActive = screen
      .getAllByTestId("settings-nav-link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(desktopActive).toHaveLength(1)
    expect(desktopActive[0]).toHaveAttribute("href", "/settings/models")
    expect(desktopActive[0]?.className).toContain("bg-selected")
    desktop.unmount()
    restoreSettingsMedia()

    stubSettingsWide(false)
    const user = userEvent.setup()
    wrapRoutes(["/settings/models"])
    await user.click(screen.getByTestId("settings-index-trigger"))
    const drawerActive = within(screen.getByTestId("settings-drawer-panel"))
      .getAllByTestId("settings-nav-link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(drawerActive).toHaveLength(1)
    expect(drawerActive[0]).toHaveAttribute("href", "/settings/models")
    expect(drawerActive[0]?.className).toContain("bg-selected")
  })

  it("opens the drawer from one labelled trigger and dismisses it on navigation", async () => {
    const user = userEvent.setup()
    wrapRoutes()

    // Below `lg` no index is rendered above the detail page.
    expect(screen.queryAllByTestId("settings-nav-link")).toHaveLength(0)
    const trigger = screen.getByTestId("settings-index-trigger")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    await user.click(trigger)
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    const dialog = screen.getByRole("dialog", { name: "Settings" })
    const search = within(dialog).getByTestId("settings-search")
    await waitFor(() => expect(search).toHaveFocus())

    await user.click(within(dialog).getByRole("link", { name: "Models" }))
    expect(await screen.findByText("Models page")).toBeInTheDocument()
    expect(screen.queryByTestId("settings-drawer")).not.toBeInTheDocument()
  })

  it("closes the drawer on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup()
    wrapRoutes()
    const trigger = screen.getByTestId("settings-index-trigger")
    await user.click(trigger)
    expect(screen.getByTestId("settings-drawer")).toBeInTheDocument()

    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() =>
      expect(screen.queryByTestId("settings-drawer")).not.toBeInTheDocument(),
    )
    expect(trigger).toHaveFocus()
  })

  it("closes the drawer on a backdrop click and returns focus to the trigger", async () => {
    const user = userEvent.setup()
    wrapRoutes()
    const trigger = screen.getByTestId("settings-index-trigger")
    await user.click(trigger)

    await user.click(screen.getByTestId("settings-drawer-backdrop"))
    await waitFor(() =>
      expect(screen.queryByTestId("settings-drawer")).not.toBeInTheDocument(),
    )
    expect(trigger).toHaveFocus()
  })

  it("redirects an unknown /settings path to the overview", async () => {
    stubSettingsWide(true)
    wrapRoutes(["/settings/bogus"])
    expect(await screen.findByText("Overview page")).toBeInTheDocument()
  })
})

describe("ServerStatus rows island host (#165, #261)", () => {
  it("passes strict host-resolved props over an overlay on the dl only", async () => {
    apiMocks.info.mockResolvedValue(fakeInfo({ artifacts: { available: false } }))
    renderIndex()
    const section = await screen.findByTestId("server-status")
    expect(section).toHaveAttribute("aria-label", "Server status")
    const heading = within(section).getByRole("heading", { level: 2, name: "Server status" })
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(heading).toHaveFocus()

    const dl = section.querySelector("dl")
    expect(dl).not.toBeNull()
    expect(dl).toHaveClass("relative", "mt-2")
    expect(dl?.style.getPropertyValue("--server-status-rows-seat")).toBe("148px")
    expect(SERVER_STATUS_ROWS_SEAT).toBe(148)

    const rows = dl?.querySelectorAll(":scope > div.border-b")
    expect(rows).toHaveLength(4)
    for (const row of rows ?? []) {
      expect(row.className).toBe(
        "flex items-center justify-between gap-4 border-b border-subtle py-2 text-sm",
      )
      expect(row.querySelector("dt")).not.toBeNull()
      expect(row.querySelector("dd")).not.toBeNull()
    }
    expect(within(section).getByTestId("status-version")).toHaveTextContent("2.2.0")
    expect(within(section).getByTestId("status-host")).toHaveTextContent("Host reachable")
    expect(within(section).getByTestId("status-dictation")).toHaveTextContent("Available")
    expect(within(section).getByTestId("status-documents")).toHaveTextContent("Unavailable")
    expect(screen.getByTestId("fallback-settings")).toBeInTheDocument()

    const overlay = dl?.querySelector(':scope > div[aria-hidden="true"]')
    expect(overlay).not.toBeNull()
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay?.querySelector('[data-rune-island="openchat-server-status-rows"]')).not.toBeNull()
    expect(overlay?.querySelector('[data-rune-island="openchat-server-status-rows"]')).toHaveClass(
      "h-[var(--server-status-rows-seat)]",
      "w-full",
    )
    expect(seen).toEqual([
      {
        island: "openchat-server-status-rows",
        props: {
          versionText: "2.2.0",
          hostText: "Host reachable",
          dictationText: "Available",
          documentsText: "Unavailable",
          seat: 148,
        },
      },
    ])
  })

  it("localizes all row texts and handles null info.server and unreachable host", async () => {
    apiMocks.info.mockResolvedValue(
      fakeInfo({
        host: { reachable: false },
        server: null,
        dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
        artifacts: { available: false },
      }),
    )
    renderIndex("de")
    const section = await screen.findByTestId("server-status")
    expect(section).toHaveAttribute("aria-label", "Serverstatus")
    expect(within(section).getByTestId("status-version")).toHaveTextContent("Nicht verfügbar")
    expect(within(section).getByTestId("status-host")).toHaveTextContent("Host nicht erreichbar")
    expect(within(section).getByTestId("status-dictation")).toHaveTextContent("Nicht verfügbar")
    expect(within(section).getByTestId("status-documents")).toHaveTextContent("Nicht verfügbar")
    expect(seen).toEqual([
      {
        island: "openchat-server-status-rows",
        props: {
          versionText: "Nicht verfügbar",
          hostText: "Host nicht erreichbar",
          dictationText: "Nicht verfügbar",
          documentsText: "Nicht verfügbar",
          seat: 148,
        },
      },
    ])
  })

  it("keeps the load-failed branch host-only with no island when info is null", async () => {
    apiMocks.info.mockRejectedValue(new Error("offline"))
    renderIndex()
    const section = await screen.findByTestId("server-status")
    expect(within(section).getByText("Server status could not be loaded.")).toBeInTheDocument()
    expect(section.querySelector("dl")).toBeNull()
    expect(seen).toEqual([])
    expect(screen.getByTestId("fallback-settings")).toBeInTheDocument()
  })
})
