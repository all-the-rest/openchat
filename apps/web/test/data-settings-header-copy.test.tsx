import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  DATA_SETTINGS_HEADER_COPY_MAX_SEAT,
  DATA_SETTINGS_HEADER_COPY_MIN_SEAT,
  DataSettings,
  dataSettingsHeaderCopySeat,
} from "../src/settings/DataSettings"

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
    const existing = harness.seen.findIndex((seen) => seen.island === island)
    if (existing >= 0) harness.seen[existing] = entry
    else harness.seen.push(entry)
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
  listSessions: vi.fn(),
  listMessages: vi.fn(),
  saveBlob: vi.fn(),
  deleteAllData: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))
vi.mock("../src/artifacts/files", () => ({ saveBlob: mocks.saveBlob }))

const EN = {
  heading: "Data",
  description: "Export your chats as Markdown files.",
  seat: 74,
}
const DE = {
  heading: "Daten",
  description: "Exportieren Sie Ihre Chats als Markdown-Dateien.",
  seat: 94,
}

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
        <DataSettings />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-data-settings-header-copy")
}

function copyBox(name = EN.heading) {
  return screen.getByRole("heading", { name, level: 2 }).parentElement!
}

function overlay(name?: string) {
  return copyBox(name).querySelector('[aria-hidden="true"]')!
}

function copySurface(name?: string) {
  return overlay(name).querySelector('[data-rune-island="openchat-data-settings-header-copy"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.listSessions.mockResolvedValue([SESSION])
  mocks.listMessages.mockResolvedValue([MESSAGE])
  mocks.saveBlob.mockResolvedValue(undefined)
  mocks.deleteAllData.mockResolvedValue({
    ok: true,
    partial: false,
    deleted: { sessions: 1, schedules: 0, companions: 0, pets: 0, chatFiles: 0, artifacts: 0, memory: false, push: 0 },
    failed: [],
    skipped: [],
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("data settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(4)
    expect([...EN.description].length).toBe(36)
    expect([...DE.heading].length).toBe(5)
    expect([...DE.description].length).toBe(48)
    expect(dataSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(dataSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(DATA_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(dataSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(dataSettingsHeaderCopySeat("", "")).toBe(54)
    expect(dataSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(dataSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(dataSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(dataSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(DATA_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the host frame, live region, exports and deletion section", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const frame = screen.getByTestId("settings-data")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h2 + p copy block sits inside the seated overlay.
    expect(copyBox()).toHaveClass("relative", "min-h-[var(--data-settings-header-copy-seat)]")
    expect(copyBox().style.getPropertyValue("--data-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    expect(overlay()).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay()).toHaveClass("h-[var(--data-settings-header-copy-seat)]")
    expect(overlay().querySelector('[data-rune-island="openchat-data-settings-header-copy"]'))
      .toHaveClass("h-[var(--data-settings-header-copy-seat)]", "w-full")

    const status = screen.getByTestId("data-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveClass("min-h-5")
    const row = await screen.findByTestId("data-session-row")
    const exportAll = screen.getByTestId("data-export-all")
    const exportSession = screen.getByTestId("data-export-session")
    const deletion = screen.getByTestId("data-delete-section")
    const note = screen.getByText(/Exports contain message text/)
    for (const hostEl of [status, row, exportAll, exportSession, note, deletion]) {
      expect(copyBox().contains(hostEl)).toBe(false)
      expect(overlay().contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-data-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    // The Wave-10 sibling island stays mounted with its own copy props.
    expect(harness.seen.some((entry) => entry.island === "openchat-data-deletion-copy")).toBe(true)

    // Programmatic heading focus and the host export flows stay host-owned.
    heading.focus()
    expect(heading).toHaveFocus()
    await user.click(exportSession)
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    expect(await screen.findByText("Export downloaded.")).toBeInTheDocument()
    await waitFor(() => expect(exportSession).toHaveFocus())
    expect(copySurface()).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 94 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(copySurface(DE.heading)).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(copyBox(DE.heading).style.getPropertyValue("--data-settings-header-copy-seat"))
      .toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-data-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the retry branch, alert region and retry focus outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.listSessions
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
      .mockResolvedValue([])
    renderSection("en")

    const retry = await screen.findByTestId("data-retry")
    expect(retry).toHaveClass("min-h-11")
    expect(screen.getByRole("alert")).toHaveTextContent("The chats could not be loaded.")
    expect(overlay().contains(retry)).toBe(false)
    expect(overlay().contains(screen.getByTestId("data-status"))).toBe(false)

    await user.click(retry)
    await waitFor(() => expect(screen.getByTestId("data-retry")).toHaveFocus())
    await user.click(screen.getByTestId("data-retry"))
    expect(await screen.findByText("No chats to export yet.")).toBeVisible()
    await waitFor(() => expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toHaveFocus())
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-data-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps the Wave-10 deletion island and its status region interactive below the overlay", async () => {
    const user = userEvent.setup()
    renderSection("en")
    const confirm = screen.getByTestId("data-delete-confirm")
    fireEvent.change(confirm, { target: { value: "DELETE" } })
    await user.click(screen.getByTestId("data-delete-button"))
    expect(await screen.findByTestId("data-delete-reload")).toBeInTheDocument()
    expect(overlay().contains(confirm)).toBe(false)
    expect(overlay().contains(screen.getByTestId("data-delete-status"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-data-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "settings.dataDescription": oversized } })
    try {
      expect(dataSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("data-session-row")).toBeInTheDocument()
      expect(copyBox()).not.toHaveClass("relative")
      expect(copyBox().querySelector('[aria-hidden="true"]')).toBeNull()
      expect(screen.queryAllByTestId("rune-surface").some(
        (el) => el.getAttribute("data-rune-island") === "openchat-data-settings-header-copy",
      )).toBe(false)
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.dataDescription": EN.description } })
    }
  })
})
