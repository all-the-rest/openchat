import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  CONNECTORS_SETTINGS_HEADER_COPY_MAX_SEAT,
  CONNECTORS_SETTINGS_HEADER_COPY_MIN_SEAT,
  ConnectorsSettings,
  connectorsSettingsHeaderCopySeat,
} from "../src/settings/ConnectorsSettings"
import { MotionProvider } from "../src/theme/motion"
import { ThemeProvider } from "../src/theme/provider"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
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
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen[harness.seen.length - 1]
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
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

const mocks = vi.hoisted(() => ({
  apps: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN = {
  heading: "Connectors",
  description: "Connected apps of this workspace. Connect or disconnect them in Apps.",
  seat: 114,
}
const DE = {
  heading: "Konnektoren",
  description:
    "Verbundene Apps dieses Arbeitsbereichs. Verbinden oder trennen Sie sie unter Apps.",
  seat: 134,
}

const SERVERS = [
  { name: "docs", title: "Docs", status: "connected", url: "https://mcp.internal/docs-secret" },
  { name: "mail", status: "needs_auth" },
]

function defaultApps() {
  return {
    available: true,
    servers: SERVERS,
    skills: [],
  }
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderSection(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          {withSwitch ? <LocaleSwitch /> : null}
          <MemoryRouter initialEntries={["/settings/connectors"]}>
            <ConnectorsSettings />
          </MemoryRouter>
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-connectors-settings-header-copy")
}

function copyOverlay() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 2 })
  return heading.parentElement!.querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  mocks.apps.mockReset()
  mocks.apps.mockResolvedValue(defaultApps())
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("connectors settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(10)
    expect([...EN.description].length).toBe(69)
    expect([...DE.heading].length).toBe(11)
    expect([...DE.description].length).toBe(82)
    expect(connectorsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(connectorsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(CONNECTORS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(connectorsSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(connectorsSettingsHeaderCopySeat("", "")).toBe(54)
    expect(connectorsSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(connectorsSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(connectorsSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(connectorsSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(CONNECTORS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the host frame, live region, rows and link", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const frame = screen.getByTestId("settings-connectors")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h2 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--connectors-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--connectors-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--connectors-settings-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-connectors-settings-header-copy"]'))
      .toHaveClass("h-[var(--connectors-settings-header-copy-seat)]", "w-full")

    const status = screen.getByTestId("connectors-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(screen.getAllByRole("status")).toHaveLength(2)
    const rows = await screen.findAllByTestId("connector-row")
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent("Docs")
    expect(rows[0]).toHaveTextContent("Connected")
    expect(rows[1]).toHaveTextContent("Needs auth")
    const appsLink = screen.getByRole("link", { name: /Open Apps/ })
    expect(appsLink).toHaveAttribute("href", "/apps")
    const hostEl = [status, ...rows, appsLink]
    for (const element of hostEl) {
      expect(copyBox.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }
    expect(document.body.textContent).not.toContain("https://mcp.internal/docs-secret")
    expect(JSON.stringify(copyIsland())).not.toContain("docs")
    expect(JSON.stringify(copyIsland())).not.toContain("connected")

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-connectors-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    // The programmatic heading focus target stays host-owned.
    heading.focus()
    expect(heading).toHaveFocus()
    await user.click(appsLink)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 134 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--connectors-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-connectors-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the failed-load alert and retry focus flow outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.apps
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
    renderSection("en")
    const alert = await screen.findByText("Apps could not be loaded.")
    expect(alert).toHaveAttribute("role", "alert")
    let overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    expect(overlay.contains(screen.getByTestId("connectors-retry"))).toBe(false)

    // Retry parks on the status region and settles back to Retry on failure.
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() => expect(screen.getByTestId("connectors-retry")).toHaveFocus())
    overlay = copyOverlay()
    expect(overlay.contains(screen.getByTestId("connectors-retry"))).toBe(false)
    await user.click(screen.getByTestId("connectors-retry"))
    expect(await screen.findAllByTestId("connector-row")).toHaveLength(2)
    // Retry succeeded (Retry unmounted): focus settles back to the host heading.
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toHaveFocus(),
    )
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-connectors-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps unavailable and empty states outside the overlay", async () => {
    mocks.apps.mockResolvedValueOnce({ available: false, servers: [], skills: [] })
    const first = renderSection("en")
    const unavailable = await screen.findByText("Apps are not available in this deployment.")
    expect(copyOverlay().contains(unavailable)).toBe(false)
    expect(screen.queryByRole("link", { name: /Open Apps/ })).toBeNull()
    first.unmount()

    mocks.apps.mockResolvedValueOnce({ available: true, servers: [], skills: [] })
    renderSection("en")
    const noServers = await screen.findByText("No MCP servers are configured.")
    expect(copyOverlay().contains(noServers)).toBe(false)
    expect(screen.queryByTestId("connector-row")).toBeNull()
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "settings.connectorsDescription": oversized } })
    try {
      expect(connectorsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findAllByTestId("connector-row")).toHaveLength(2)
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.connectorsDescription": EN.description } })
    }
  })
})
