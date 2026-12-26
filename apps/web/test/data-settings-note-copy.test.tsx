import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  DATA_SETTINGS_NOTE_COPY_MAX_SEAT,
  DATA_SETTINGS_NOTE_COPY_MIN_SEAT,
  DataSettings,
  dataSettingsNoteCopySeat,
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
    const previous = harness.seen.find((seen) => seen.instance === instance.current)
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

const mocks = vi.hoisted(() => ({
  listSessions: vi.fn(),
  listMessages: vi.fn(),
  saveBlob: vi.fn(),
  deleteAllData: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))
vi.mock("../src/artifacts/files", () => ({ saveBlob: mocks.saveBlob }))

const EN_NOTE =
  "Exports contain message text plus tool and artifact names with their status — no tool bodies."
const DE_NOTE =
  "Exporte enthalten Nachrichtentext sowie Namen und Status von Werkzeugen und Artefakten — keine Werkzeuginhalte."
const ISLAND = "openchat-data-settings-note-copy"
const HEADER_ISLAND = "openchat-data-settings-header-copy"
const DELETION_ISLAND = "openchat-data-deletion-copy"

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

function noteIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function noteBox(note = EN_NOTE) {
  const noteEl = screen.getByText(note, { selector: "p" })
  return { note: noteEl, wrapper: noteEl.parentElement as HTMLElement }
}

function noteOverlay(note?: string) {
  return noteBox(note).wrapper.querySelector('[aria-hidden="true"]')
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

describe("data settings note copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(93)
    expect([...DE_NOTE].length).toBe(111)
    expect(dataSettingsNoteCopySeat(EN_NOTE)).toBe(85)
    expect(dataSettingsNoteCopySeat(DE_NOTE)).toBe(102)
    expect(DATA_SETTINGS_NOTE_COPY_MIN_SEAT).toBe(17)
    expect(DATA_SETTINGS_NOTE_COPY_MAX_SEAT).toBe(160)
    expect(dataSettingsNoteCopySeat("x")).toBe(17)
    expect(dataSettingsNoteCopySeat("")).toBe(17)
    expect(dataSettingsNoteCopySeat("x".repeat(22 * 9))).toBe(153)
    expect(dataSettingsNoteCopySeat("x".repeat(22 * 10))).toBeNull()
    expect(dataSettingsNoteCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the single note paragraph", async () => {
    renderSection("en")
    expect(await screen.findByTestId("data-session-row")).toBeInTheDocument()

    const frame = screen.getByTestId("settings-data")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const { note, wrapper } = noteBox()
    expect(note).toHaveClass("text-xs", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(frame)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--data-settings-note-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--data-settings-note-copy-seat")).toBe("85px")
    const overlay = noteOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--data-settings-note-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--data-settings-note-copy-seat)]", "w-full")

    // The 24 pt gaps on both sides keep every neighbour outside the overlay.
    const status = screen.getByTestId("data-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    const hostEls = [
      screen.getByRole("heading", { name: "Data", level: 2 }),
      status,
      screen.getByTestId("data-export-all"),
      screen.getByTestId("data-session-row"),
      screen.getByTestId("data-export-session"),
      screen.getByTestId("data-delete-section"),
      screen.getByTestId("data-delete-confirm"),
      screen.getByTestId("data-delete-button"),
    ]
    for (const hostEl of hostEls) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.island).toBe(ISLAND)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 85 })
    expect(Object.keys(noteIslands().at(0)!.props)).toEqual(["noteText", "seat"])
    // Sibling islands stay independently mounted with their own strict props.
    expect(harness.seen.some((entry) => entry.island === HEADER_ISLAND)).toBe(true)
    expect(harness.seen.some((entry) => entry.island === DELETION_ISLAND)).toBe(true)
  })

  it("passes German props with the exact 102 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(await screen.findByTestId("data-session-row")).toBeInTheDocument()
    const initial = noteIslands().at(-1)
    expect(initial?.props).toEqual({ noteText: EN_NOTE, seat: 85 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_NOTE, { selector: "p" }))
      .toHaveClass("text-xs", "text-muted", "break-words")
    expect(noteBox(DE_NOTE).wrapper.style.getPropertyValue("--data-settings-note-copy-seat"))
      .toBe("102px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(noteIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { noteText: DE_NOTE, seat: 102 },
    })
    expect(Object.keys(noteIslands().at(-1)!.props)).toEqual(["noteText", "seat"])
  })

  it("keeps the export-all and per-session export focus lifecycle outside the overlay", async () => {
    const user = userEvent.setup()
    renderSection("en")
    const row = await screen.findByTestId("data-session-row")
    const exportSession = within(row).getByTestId("data-export-session")
    const exportAll = screen.getByTestId("data-export-all")
    const { wrapper } = noteBox()

    await user.click(exportSession)
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(1))
    expect(await screen.findByText("Export downloaded.")).toBeInTheDocument()
    await waitFor(() => expect(exportSession).toHaveFocus())

    await user.click(exportAll)
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(exportAll).toHaveFocus())

    expect(wrapper.contains(exportSession)).toBe(false)
    expect(wrapper.contains(exportAll)).toBe(false)
    expect(noteOverlay()!.contains(exportSession)).toBe(false)
    expect(noteOverlay()!.contains(exportAll)).toBe(false)
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.island).toBe(ISLAND)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 85 })
  })

  it("keeps the loading/retry branch and heading focus outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.listSessions
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
      .mockResolvedValue([])
    renderSection("en")

    const retry = await screen.findByTestId("data-retry")
    expect(retry).toHaveClass("min-h-11")
    expect(screen.getByRole("alert")).toHaveTextContent("The chats could not be loaded.")
    expect(noteOverlay()!.contains(retry)).toBe(false)
    expect(noteOverlay()!.contains(screen.getByTestId("data-status"))).toBe(false)

    await user.click(retry)
    await waitFor(() => expect(screen.getByTestId("data-retry")).toHaveFocus())
    await user.click(screen.getByTestId("data-retry"))
    expect(await screen.findByText("No chats to export yet.")).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Data", level: 2 })).toHaveFocus(),
    )
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.island).toBe(ISLAND)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 85 })
  })

  it("keeps the Wave-10 deletion island interactive below the overlay", async () => {
    const user = userEvent.setup()
    renderSection("en")
    const confirm = screen.getByTestId("data-delete-confirm")
    fireEvent.change(confirm, { target: { value: "DELETE" } })
    await user.click(screen.getByTestId("data-delete-button"))
    expect(await screen.findByTestId("data-delete-reload")).toBeInTheDocument()
    expect(noteOverlay()!.contains(confirm)).toBe(false)
    expect(noteOverlay()!.contains(screen.getByTestId("data-delete-status"))).toBe(false)
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.island).toBe(ISLAND)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 85 })
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", async () => {
    const oversized = "x".repeat(22 * 10)
    expect(dataSettingsNoteCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_NOTE : DE_NOTE
      i18n.load({ [locale]: { "settings.dataNote": oversized } })
      try {
        cleanup()
        renderSection(locale)
        expect(screen.getByText(oversized, { selector: "p" }))
          .toHaveClass("text-xs", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).not.toHaveClass(
          "relative", "min-h-[var(--data-settings-note-copy-seat)]",
        )
        expect(wrapper.style.getPropertyValue("--data-settings-note-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(noteIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "settings.dataNote": original } })
      }
    }
  })
})
