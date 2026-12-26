import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { RuneAgentsPage } from "../src/pages/RuneAgentsPage"
import { AgentsSettings } from "../src/settings/AgentsSettings"
import {
  MEMORY_SETTINGS_COPY_MAX_SEAT,
  MEMORY_SETTINGS_COPY_MIN_SEAT,
  MemorySettings,
  memorySettingsCopySeat,
} from "../src/settings/MemorySettings"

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

const EN = {
  heading: "Memory",
  description:
    "Saved facts can be shared with agents across chats. These switches never change the facts themselves.",
  seat: 92,
}
const DE = {
  heading: "Gedächtnis",
  description:
    "Gespeicherte Fakten können in Chats mit Agenten geteilt werden. Diese Schalter ändern die Fakten selbst nie.",
  seat: 92,
}

const fetchMock = vi.fn()

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function requestUrl(input: unknown): string {
  return typeof input === "string" ? input : String((input as Request).url)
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
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <MemorySettings />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-memory-settings-copy")
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = requestUrl(input)
    if (url === "/api/memory/settings") {
      return json({ sharedMemory: (init?.method ?? "GET") === "GET" })
    }
    throw new Error(`unexpected request: ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("memory settings copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 17*d at 22 heading / 28 description conservative columns.
    expect([...EN.heading].length).toBe(6)
    expect([...EN.description].length).toBe(101)
    expect([...DE.heading].length).toBe(10)
    expect([...DE.description].length).toBe(108)
    expect(memorySettingsCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(memorySettingsCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 17 = 41 pt, equal to the defensive floor.
    expect(MEMORY_SETTINGS_COPY_MIN_SEAT).toBe(41)
    expect(memorySettingsCopySeat("x", "y")).toBe(41)
    expect(memorySettingsCopySeat("", "")).toBe(41)
    expect(memorySettingsCopySeat("x", "x".repeat(28 * 11))).toBe(211)
    expect(memorySettingsCopySeat("x", "x".repeat(28 * 12))).toBeNull()
    expect(memorySettingsCopySeat("x".repeat(22 * 9), "y")).toBe(201)
    expect(memorySettingsCopySeat("x".repeat(22 * 10), "y")).toBeNull()
    expect(MEMORY_SETTINGS_COPY_MAX_SEAT).toBe(220)
  })

  it("passes strict en props and keeps the host frame, live region, toggle, hint and link", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const frame = screen.getByTestId("memory-settings")
    expect(frame).toHaveClass("mt-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 4 })
    expect(heading).toHaveClass("text-sm", "font-medium", "break-words")
    expect(screen.getByText(EN.description)).toHaveClass("mt-1", "text-xs", "text-muted", "break-words")

    // Only the h4 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--memory-settings-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--memory-settings-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--memory-settings-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-memory-settings-copy"]'))
      .toHaveClass("h-[var(--memory-settings-copy-seat)]", "w-full")

    const status = await screen.findByTestId("memory-settings-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveClass("min-h-5")
    const toggle = await screen.findByTestId("memory-settings-shared")
    const label = screen.getByText("Share memory with agents")
    const hint = screen.getByText(/not changed or deleted/)
    const archive = screen.getByTestId("memory-settings-archive")
    expect(toggle).toHaveAttribute("type", "checkbox")
    expect(label).toHaveAttribute("for", toggle.getAttribute("id"))
    expect(archive).toHaveAttribute("href", "/memory")
    for (const hostEl of [status, toggle, label, hint, archive]) {
      expect(copyBox.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-settings-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    await user.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    expect(status).toHaveTextContent("Memory setting saved.")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 92 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 4 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 4 }).parentElement!.style
      .getPropertyValue("--memory-settings-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-memory-settings-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the failed-save alert host-owned", async () => {
    const user = userEvent.setup()
    renderSection("en")
    const toggle = await screen.findByTestId("memory-settings-shared")
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      expect(requestUrl(input)).toBe("/api/memory/settings")
      expect((init?.method ?? "GET")).toBe("POST")
      return json({ error: { code: "internal", message: "nope" } }, 500)
    })
    await user.click(toggle)
    expect(await screen.findByText("The memory setting could not be saved."))
      .toHaveAttribute("role", "alert")
    expect(toggle).toBeChecked()

    const overlay = screen.getByRole("heading", { name: EN.heading, level: 4 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(overlay.contains(screen.getByText("The memory setting could not be saved."))).toBe(false)
    expect(overlay.contains(screen.getByTestId("memory-settings-status"))).toBe(false)
  })

  it("retries a failed load without covering the retry button", async () => {
    const user = userEvent.setup()
    let calls = 0
    fetchMock.mockImplementation(async (input: unknown) => {
      expect(requestUrl(input)).toBe("/api/memory/settings")
      calls += 1
      return calls === 1
        ? json({ error: { code: "internal" } }, 500)
        : json({ sharedMemory: true })
    })
    renderSection("en")
    expect(await screen.findByText("The memory settings could not be loaded."))
      .toHaveAttribute("role", "alert")
    await user.click(screen.getByTestId("memory-settings-retry"))
    expect(await screen.findByTestId("memory-settings-shared")).toBeChecked()
    const overlay = screen.getByRole("heading", { name: EN.heading, level: 4 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(overlay.contains(screen.getByTestId("memory-settings-shared"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-settings-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps the unsupported branch host-owned while the copy island stays mounted", async () => {
    fetchMock.mockImplementation(async () =>
      json({ error: { code: "unsupported", message: "no" } }, 501))
    renderSection("de")
    expect(await screen.findByText("Gedächtniseinstellungen sind auf diesem Server nicht verfügbar."))
      .toBeInTheDocument()
    expect(screen.queryByTestId("memory-settings-shared")).not.toBeInTheDocument()
    expect(screen.getByTestId("memory-settings-archive")).toHaveAttribute("href", "/memory")
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-settings-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    }])
  })

  it("mounts the same 92 pt copy island in both AgentsSettings and RuneAgentsPage contexts", async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = requestUrl(input)
      if (url === "/api/memory/settings") return json({ sharedMemory: true })
      return json({})
    })

    const runeView = render(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <RuneAgentsPage />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(await screen.findByTestId("memory-settings")).toBeInTheDocument()
    const islands = [...document.querySelectorAll<HTMLElement>("[data-rune-island]")]
      .map((el) => el.dataset.runeIsland)
    expect(islands.indexOf("openchat-agents")).toBeLessThan(
      islands.indexOf("openchat-memory-settings-copy"),
    )
    expect(copyIsland().length).toBeGreaterThan(0)
    expect(copyIsland().at(-1)).toEqual(expect.objectContaining({
      island: "openchat-memory-settings-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }))
    runeView.unmount()

    harness.seen.length = 0
    harness.nextInstance = 0
    render(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <AgentsSettings />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(await screen.findByTestId("memory-settings")).toBeInTheDocument()
    expect(copyIsland().length).toBeGreaterThan(0)
    expect(copyIsland().at(-1)).toEqual(expect.objectContaining({
      island: "openchat-memory-settings-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }))
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(28 * 12)
    i18n.load({ en: { "settings.memoryDescription": oversized } })
    try {
      expect(memorySettingsCopySeat(EN.heading, oversized)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 4 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("memory-settings-shared")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.memoryDescription": EN.description } })
    }
  })
})
