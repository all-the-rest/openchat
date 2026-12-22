import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom"
import { afterEach, describe, expect, it } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { restoreSettingsMedia, stubSettingsWide } from "./settings-media"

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
