import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, type ReactNode } from "react"
import { MemoryRouter, Navigate, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  SETTINGS_NAV_GROUP_LABEL_COPY_MAX_SEAT,
  SETTINGS_NAV_GROUP_LABEL_COPY_MIN_SEAT,
  SettingsNav,
  settingsNavGroupLabelCopySeat,
} from "../src/settings/SettingsNav"
import { SettingsLayout } from "../src/settings/SettingsLayout"
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "../src/settings/sections"
import { ThemeProvider } from "../src/theme/provider"
import { restoreSettingsMedia, stubSettingsWide } from "./settings-media"

const ISLAND = "openchat-settings-nav-group-label-copy"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible h2, section
// frames, search input and links. Rust tests cover visuals, AA inks and a11y
// hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) {
      harness.nextInstance[island] = (harness.nextInstance[island] ?? 0) + 1
      instance.current = harness.nextInstance[island]
    }
    const entry = { instance: instance.current, island, props }
    const previous = harness.seen.find(
      (seen) => seen.instance === instance.current && seen.island === island,
    )
    if (!previous || JSON.stringify(previous.props) !== JSON.stringify(props)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const EN_LABELS = [
  "IDENTITY",
  "APP BEHAVIOUR",
  "DATA & PRIVACY",
  "INTEGRATIONS",
  "COMPANION",
  "ADMINISTRATION",
] as const
const DE_LABELS = [
  "IDENTITÄT",
  "APP-VERHALTEN",
  "DATEN & DATENSCHUTZ",
  "INTEGRATIONEN",
  "COMPANION",
  "VERWALTUNG",
] as const
const DE_SEATS = [21, 21, 38, 21, 21, 21] as const
const GROUP_IDS = SETTINGS_GROUPS.map((group) => group.id)

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function wrap(node: ReactNode, locale: "en" | "de" = "en", withSwitch = false) {
  return (
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter>{node}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>
  )
}

function wrapLayout() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/settings"]}>
          <Routes>
            <Route path="/settings" element={<SettingsLayout />}>
              <Route index element={<h2 tabIndex={-1}>Overview page</h2>} />
              <Route path="*" element={<Navigate to="/settings" replace />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

/** Latest props observed per mounted instance, in mount order. */
function latestPerInstance() {
  const byInstance = new Map<
    number,
    { instance: number; island: string; props: Record<string, unknown> }
  >()
  for (const entry of copyIsland()) byInstance.set(entry.instance, entry)
  return [...byInstance.values()].sort((a, b) => a.instance - b.instance)
}

function groupParts(testid: string) {
  const section = screen.getByTestId(testid)
  const heading = within(section).getByRole("heading", { level: 2 })
  const wrapper = heading.parentElement as HTMLElement
  const overlay = wrapper.querySelector('[aria-hidden="true"]')
  return { section, heading, wrapper, overlay }
}

function expectedProps(
  labels: readonly string[],
  seats: readonly number[],
  instances?: readonly number[],
) {
  return labels.map((label, i) => ({
    instance: instances?.[i] ?? i + 1,
    island: ISLAND,
    props: { labelText: label, seat: seats[i] },
  }))
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = {}
})

afterEach(() => {
  restoreSettingsMedia()
})

describe("settings nav group label copy island (#165, #261)", () => {
  it("computes exact host seats for every en/de group label, the floor and the cap", () => {
    // 17*lines + 4 over 16 conservative columns on the 223 pt text column.
    for (const label of EN_LABELS) {
      expect([...label].length).toBeLessThanOrEqual(16)
      expect(settingsNavGroupLabelCopySeat(label)).toBe(21)
    }
    for (const label of DE_LABELS) {
      expect(settingsNavGroupLabelCopySeat(label)).toBe(
        17 * Math.max(1, Math.ceil([...label].length / 16)) + 4,
      )
    }
    expect([...EN_LABELS[5]!].length).toBe(14) // ADMINISTRATION
    expect([...DE_LABELS[2]!].length).toBe(19) // DATEN & DATENSCHUTZ
    expect(settingsNavGroupLabelCopySeat("DATA & PRIVACY")).toBe(21)
    expect(settingsNavGroupLabelCopySeat("DATEN & DATENSCHUTZ")).toBe(38)
    expect(SETTINGS_NAV_GROUP_LABEL_COPY_MIN_SEAT).toBe(21)
    expect(SETTINGS_NAV_GROUP_LABEL_COPY_MAX_SEAT).toBe(120)
    expect(settingsNavGroupLabelCopySeat("x")).toBe(21)
    expect(settingsNavGroupLabelCopySeat("")).toBe(21)
    expect(settingsNavGroupLabelCopySeat("x".repeat(16 * 6))).toBe(106)
    expect(settingsNavGroupLabelCopySeat("x".repeat(16 * 6 + 1))).toBeNull()
    expect(settingsNavGroupLabelCopySeat("x".repeat(1_000))).toBeNull()
    expect(settingsNavGroupLabelCopySeat("界".repeat(400))).toBeNull()
  })

  it("passes strict host-uppercased props for all 6 groups and confines overlays to the h2 boxes", () => {
    render(wrap(<SettingsNav sections={SETTINGS_SECTIONS} />))

    const nav = screen.getByTestId("settings-nav-list")
    expect(nav).toHaveAttribute("aria-label", "Settings")
    expect(nav).toHaveClass("mt-4", "flex", "flex-col", "gap-4")
    expect(screen.getByRole("searchbox", { name: "Search settings" }))
      .toHaveAttribute("data-testid", "settings-search")
    expect(screen.getAllByTestId("settings-nav-link")).toHaveLength(SETTINGS_SECTIONS.length)

    const ids = new Set<string>()
    for (let i = 0; i < GROUP_IDS.length; i++) {
      const { section, heading, wrapper, overlay } = groupParts(`settings-group-${GROUP_IDS[i]}`)
      expect(section).toHaveAttribute("aria-labelledby", heading.id)
      expect(heading.id).toBeTruthy()
      expect(ids.has(heading.id)).toBe(false)
      ids.add(heading.id)
      expect(heading).toHaveTextContent(
        getI18n("en")._(SETTINGS_GROUPS[i]!.label),
      )
      expect(heading).toHaveClass(
        "px-3", "pb-1", "text-xs", "font-medium", "uppercase",
        "tracking-wide", "break-words", "text-muted",
      )
      expect(wrapper).toHaveClass("relative", "min-h-[var(--settings-nav-group-label-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--settings-nav-group-label-copy-seat")).toBe("21px")
      expect(overlay).toHaveClass(
        "pointer-events-none", "absolute", "inset-x-0", "top-0",
        "h-[var(--settings-nav-group-label-copy-seat)]",
      )
      expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`)).toHaveClass(
        "h-[var(--settings-nav-group-label-copy-seat)]",
        "w-full",
      )

      // The 2 pt gap-0.5 <ul> of links stays outside the overlay.
      const ul = section.querySelector("ul")!
      expect(ul).toHaveClass("flex", "flex-col", "gap-0.5")
      expect(wrapper.contains(ul)).toBe(false)
      expect(overlay?.contains(ul)).toBe(false)
      expect(within(section).getAllByTestId("settings-nav-link").length).toBeGreaterThan(0)
    }

    expect(copyIsland()).toEqual(expectedProps(EN_LABELS, [21, 21, 21, 21, 21, 21]))
    for (const entry of copyIsland()) {
      expect(Object.keys(entry.props)).toEqual(["labelText", "seat"])
    }
  })

  it("filters in place without remount and updates seats on a locale switch", async () => {
    const user = userEvent.setup()
    render(wrap(<SettingsNav sections={SETTINGS_SECTIONS} />, "en", true))
    expect(copyIsland()).toEqual(expectedProps(EN_LABELS, [21, 21, 21, 21, 21, 21]))

    const search = screen.getByTestId("settings-search")
    fireEvent.change(search, { target: { value: "APPEAR" } })
    expect(screen.getAllByTestId("settings-nav-link").map((link) => link.textContent))
      .toEqual(["Appearance"])
    expect(screen.getByTestId("settings-group-appBehaviour")).toBeInTheDocument()
    expect(screen.queryByTestId("settings-group-identity")).not.toBeInTheDocument()
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(1)
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "2")

    await user.clear(search)
    const restoredSurfaces = Array.from(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`))
    expect(restoredSurfaces).toHaveLength(6)
    const beforeSwitch = restoredSurfaces.map((surface) =>
      Number(surface.getAttribute("data-rune-instance")),
    )
    const latestInDomOrder = (instances: number[]) => {
      const byInstance = new Map(latestPerInstance().map((entry) => [entry.instance, entry]))
      return instances.map((instance) => byInstance.get(instance)!)
    }
    expect(latestInDomOrder(beforeSwitch)).toEqual(
      expectedProps(EN_LABELS, [21, 21, 21, 21, 21, 21], beforeSwitch),
    )

    await user.click(screen.getByTestId("switch-locale"))
    expect(groupParts("settings-group-dataPrivacy").heading).toHaveTextContent("Datenschutz")
    expect(groupParts("settings-group-dataPrivacy").heading.parentElement)
      .toHaveStyle({ "--settings-nav-group-label-copy-seat": "38px" })
    const afterSwitch = latestInDomOrder(beforeSwitch)
    // Section keys stay stable: no group surface was remounted on locale switch.
    expect(afterSwitch.map((entry) => entry.instance)).toEqual(beforeSwitch)
    expect(afterSwitch).toEqual(expectedProps(DE_LABELS, DE_SEATS, beforeSwitch))
    expect(afterSwitch[2]).toEqual({
      instance: beforeSwitch[2],
      island: ISLAND,
      props: { labelText: "DATEN & DATENSCHUTZ", seat: 38 },
    })
  })

  it("serves the desktop sidebar and mobile drawer mounts with identical strict props", async () => {
    const user = userEvent.setup()
    stubSettingsWide(true)
    const desktop = wrapLayout()
    expect(screen.queryByTestId("settings-index-trigger")).not.toBeInTheDocument()
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(5)
    expect(copyIsland()).toEqual(expectedProps(EN_LABELS.slice(0, 5), [21, 21, 21, 21, 21]))
    const active = screen.getAllByTestId("settings-nav-link")
      .filter((link) => link.getAttribute("aria-current") === "page")
    expect(active).toHaveLength(1)
    expect(active[0]).toHaveClass("bg-selected")
    desktop.unmount()
    restoreSettingsMedia()

    stubSettingsWide(false)
    wrapLayout()
    expect(screen.queryAllByTestId("settings-nav-link")).toHaveLength(0)
    const trigger = screen.getByTestId("settings-index-trigger")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    await user.click(trigger)
    const dialog = screen.getByRole("dialog", { name: "Settings" })
    const drawerNav = screen.getByTestId("settings-drawer-nav")
    expect(dialog.contains(drawerNav)).toBe(true)
    await waitFor(() => expect(within(dialog).getByTestId("settings-search")).toHaveFocus())
    const drawerSurfaces = within(drawerNav).getAllByTestId("rune-surface")
    expect(drawerSurfaces).toHaveLength(5)
    const drawerInstances = drawerSurfaces.map((surface) =>
      Number(surface.getAttribute("data-rune-instance")),
    )
    expect(copyIsland().slice(-5)).toEqual(
      expectedProps(EN_LABELS.slice(0, 5), [21, 21, 21, 21, 21], drawerInstances),
    )

    // Tab trap, Escape and link dismissal stay owned by SettingsIndexDrawer.
    const links = within(drawerNav).getAllByTestId("settings-nav-link")
    links[links.length - 1]?.focus()
    await user.tab()
    expect(within(dialog).getByTestId("settings-drawer-close")).toHaveFocus()
    fireEvent.keyDown(window, { key: "Escape" })
    await waitFor(() => expect(screen.queryByTestId("settings-drawer")).toBeNull())
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    await user.click(within(screen.getByTestId("settings-drawer")).getByTestId("settings-drawer-backdrop"))
    await waitFor(() => expect(screen.queryByTestId("settings-drawer")).toBeNull())
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    await user.click(within(screen.getByRole("dialog", { name: "Settings" }))
      .getByRole("link", { name: "Models" }))
    expect(screen.queryByTestId("settings-drawer")).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM h2", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(16 * 6 + 1)
    i18n.load({ en: { "settings.group.identity": oversized } })
    try {
      expect(settingsNavGroupLabelCopySeat(oversized)).toBeNull()
      render(wrap(<SettingsNav sections={SETTINGS_SECTIONS} />))
      const { heading, wrapper, overlay } = groupParts("settings-group-identity")
      expect(heading).toHaveTextContent(oversized)
      expect(heading).toHaveClass("break-words")
      expect(wrapper).not.toHaveClass("relative", "min-h-[var(--settings-nav-group-label-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--settings-nav-group-label-copy-seat")).toBe("0px")
      expect(overlay).toBeNull()
      expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(5)
      expect(copyIsland()).toEqual(expectedProps(EN_LABELS.slice(1), [21, 21, 21, 21, 21]))
      expect(screen.getAllByTestId("settings-nav-link")).toHaveLength(SETTINGS_SECTIONS.length)
    } finally {
      i18n.load({ en: { "settings.group.identity": "Identity" } })
    }
  })
})
