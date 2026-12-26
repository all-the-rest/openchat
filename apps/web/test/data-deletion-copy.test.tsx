import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DeleteAllDataResponse } from "@openchat/contracts"
import type { Locale } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  DATA_DELETION_COPY_MAX_SEAT,
  DATA_DELETION_COPY_MIN_SEAT,
  DataDeletionSection,
  dataDeletionCopySeat,
} from "../src/settings/DataDeletionSection"

// jsdom has no wasm: record the strict island contract while the host h3 / p /
// links / confirm form / status live region stay in the DOM. Rust tests cover
// visuals, AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const mocks = vi.hoisted(() => ({ deleteAllData: vi.fn() }))
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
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
vi.mock("../src/api/client", () => ({ api: mocks }))

// Exact en/de catalog strings (apps/web-rune/catalogs/app/{en,de}.json).
const EN_TITLE = "Delete all data"
const EN_WARNING = "This permanently deletes all chats and their schedules, working files, artifacts, memory facts with their audit log and index, push subscriptions and preferences, and Companion records. It cannot be undone. Browser-local settings and host configuration are not affected."
const EN_REMINDER = "Back up anything you want to keep first: download the memory export and save artifacts one by one in the Library."
const DE_TITLE = "Alle Daten löschen"
const DE_WARNING = "Dies löscht dauerhaft alle Chats und ihre Zeitpläne, Arbeitsdateien, Artefakte, Memory-Fakten samt Audit-Log und Index, Push-Abonnements und Einstellungen sowie Companion-Datensätze. Dies kann nicht rückgängig gemacht werden. Browser-lokale Einstellungen und die Host-Konfiguration sind nicht betroffen."
const DE_REMINDER = "Sichere zuerst, was du behalten möchtest: lade den Memory-Export herunter und speichere Artefakte einzeln in der Bibliothek."

const OK: DeleteAllDataResponse = {
  ok: true,
  partial: false,
  deleted: {
    sessions: 2, schedules: 1, companions: 1, pets: 1, chatFiles: 1,
    artifacts: 1, memory: true, push: 1,
  },
  failed: [],
  skipped: [],
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="locale-switch" onClick={() => setLocale("de")}>
      Deutsch
    </button>
  )
}

function renderSection(locale: Locale = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataDeletionSection />
    </I18nProvider>,
  )
}

function copyIsland() {
  return seen.filter((entry) => entry.island === "openchat-data-deletion-copy")
}

beforeEach(() => {
  seen.length = 0
  mocks.deleteAllData.mockReset()
  mocks.deleteAllData.mockResolvedValue(OK)
})

describe("data deletion copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 28*t + 4 + 20*w + 8 + 20*r over 16 title / 18 body conservative columns.
    expect([...EN_TITLE].length).toBe(15)
    expect([...EN_WARNING].length).toBe(270)
    expect([...EN_REMINDER].length).toBe(113)
    expect([...DE_TITLE].length).toBe(18)
    expect([...DE_WARNING].length).toBe(303)
    expect([...DE_REMINDER].length).toBe(124)
    expect(dataDeletionCopySeat(EN_TITLE, EN_WARNING, EN_REMINDER)).toBe(480)
    expect(dataDeletionCopySeat(DE_TITLE, DE_WARNING, DE_REMINDER)).toBe(548)
    // One line per non-empty copy block = 28 + 4 + 20 + 8 + 20 = 80 pt,
    // above the 60 pt floor; the floor guards shortened future translations.
    expect(dataDeletionCopySeat("x", "y", "z")).toBe(80)
    expect(DATA_DELETION_COPY_MIN_SEAT).toBe(60)
    expect(DATA_DELETION_COPY_MAX_SEAT).toBe(600)
    // Cap boundary: 28 + 4 + 20 + 8 + 20*27 = 600 still mounts; 28 lines does not.
    expect(dataDeletionCopySeat("x", "y", "z".repeat(18 * 27))).toBe(600)
    expect(dataDeletionCopySeat("x", "y", "z".repeat(18 * 28))).toBeNull()
    expect(dataDeletionCopySeat(EN_TITLE, EN_WARNING, "x".repeat(1_000))).toBeNull()
    for (const glyph of ["A", "界", "🙂"]) {
      expect(dataDeletionCopySeat(glyph.repeat(400), "y", "z")).toBeNull()
      expect(dataDeletionCopySeat("x", glyph.repeat(600), "z")).toBeNull()
      expect(dataDeletionCopySeat("x", "y", glyph.repeat(600))).toBeNull()
    }
  })

  it("passes strict en props and keeps the section frame, links and controls outside the overlay", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const section = screen.getByTestId("data-delete-section")
    expect(section).toHaveClass("rounded-card", "border", "border-error/40", "bg-surface", "p-4")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 3 })
    expect(heading).toHaveClass("text-lg", "font-semibold", "outline-none")
    expect(screen.getByText(EN_WARNING)).toHaveClass("mt-1", "text-sm", "text-error")
    expect(screen.getByText(EN_REMINDER)).toHaveClass("mt-2", "text-sm", "text-muted")

    // Only the h3 + two p lines sit inside the exact-seat relative wrapper.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative")
    expect((overlay as HTMLElement).style.height).toBe("480px")
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-data-deletion-copy"]'))
      .toHaveClass("h-full", "w-full")

    const memoryLink = screen.getByTestId("data-delete-memory-link")
    const artifactsLink = screen.getByTestId("data-delete-artifacts-link")
    const input = screen.getByTestId("data-delete-confirm")
    const button = screen.getByTestId("data-delete-button")
    const status = screen.getByTestId("data-delete-status")
    const linksRow = memoryLink.parentElement!
    expect(linksRow).toHaveClass("mt-2", "flex", "flex-wrap", "gap-3")
    expect(input.parentElement).toHaveClass("mt-4", "flex", "flex-col", "gap-2")
    for (const hostNode of [linksRow, input, button, status]) {
      expect(overlay.contains(hostNode)).toBe(false)
    }
    expect(memoryLink).toHaveAttribute("href", "/api/memory/export")
    expect(artifactsLink).toHaveAttribute("href", "/library")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")

    expect(copyIsland()).toEqual([{
      island: "openchat-data-deletion-copy",
      props: { titleText: EN_TITLE, warningText: EN_WARNING, reminderText: EN_REMINDER, seat: 480 },
    }])
    expect(Object.keys(copyIsland()[0]!.props).sort()).toEqual(
      ["reminderText", "seat", "titleText", "warningText"],
    )

    // Interactive host controls remain reachable outside the overlay.
    await user.type(input, "DELETE")
    expect(button).toBeEnabled()
    expect(mocks.deleteAllData).not.toHaveBeenCalled()
  })

  it("passes German props with the exact 548 pt seat and updates props on locale change", async () => {
    const user = userEvent.setup()
    render(
      <I18nProvider initialLocale="en">
        <LocaleSwitch />
        <DataDeletionSection />
      </I18nProvider>,
    )
    expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement)
      .toHaveStyle({ height: "480px" })

    await user.click(screen.getByTestId("locale-switch"))
    const heading = screen.getByRole("heading", { name: DE_TITLE, level: 3 })
    expect((heading.parentElement as HTMLElement).style.height).toBe("548px")
    expect(screen.getByText(DE_WARNING)).toHaveClass("text-error")
    expect(screen.getByText(DE_REMINDER)).toHaveClass("text-muted")
    expect(screen.getByTestId("data-delete-confirm")).toHaveAccessibleName(
      "DELETE eingeben, um zu bestätigen",
    )
    expect(copyIsland()).toEqual([
      { island: "openchat-data-deletion-copy", props: { titleText: EN_TITLE, warningText: EN_WARNING, reminderText: EN_REMINDER, seat: 480 } },
      { island: "openchat-data-deletion-copy", props: { titleText: DE_TITLE, warningText: DE_WARNING, reminderText: DE_REMINDER, seat: 548 } },
    ])
  })

  it("keeps pending, aria-busy, live status and reload host-owned", async () => {
    const user = userEvent.setup()
    let resolve!: (value: DeleteAllDataResponse) => void
    mocks.deleteAllData.mockReturnValueOnce(
      new Promise<DeleteAllDataResponse>((done) => { resolve = done }),
    )
    renderSection("en")
    const input = screen.getByTestId("data-delete-confirm")
    const button = screen.getByTestId("data-delete-button")
    const status = screen.getByTestId("data-delete-status")

    await user.type(input, "DELETE")
    await user.click(button)
    expect(status).toHaveTextContent("Deleting data…")
    expect(input).toBeDisabled()
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)
    // Phase and token never cross into island props.
    expect(copyIsland()).toHaveLength(1)
    expect(JSON.stringify(copyIsland())).not.toContain("DELETE")

    await act(async () => { resolve(OK) })
    expect(await screen.findByTestId("data-delete-reload")).toBeInTheDocument()
    expect(status).toHaveTextContent("All server-side data was deleted. Reload this page to start fresh.")
    expect(input).toBeEnabled()
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "false"))
    expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement)
      .not.toContainElement(screen.getByTestId("data-delete-reload"))
    expect(copyIsland()).toHaveLength(1)
  })

  it("keeps partial and failed status alerts in the host live region", async () => {
    const user = userEvent.setup()
    mocks.deleteAllData.mockResolvedValueOnce({
      ok: false,
      partial: true,
      deleted: { ...OK.deleted, memory: false },
      failed: ["memory"],
      skipped: [],
    })
    renderSection("en")
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    await user.click(screen.getByTestId("data-delete-button"))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("memory")
    expect(alert).toHaveClass("text-error")
    expect(screen.queryByTestId("data-delete-reload")).toBeNull()
    expect(copyIsland()).toHaveLength(1)
  })

  it("keeps Tab focus on host links and controls, not on the hidden canvas", async () => {
    const user = userEvent.setup()
    renderSection("en")
    await user.tab()
    expect(document.activeElement).toBe(screen.getByTestId("data-delete-memory-link"))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByTestId("data-delete-artifacts-link"))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByTestId("data-delete-confirm"))
    await user.tab()
    expect(document.activeElement).not.toBe(screen.getByTestId("data-delete-button"))
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    await user.tab()
    expect(document.activeElement).toBe(screen.getByTestId("data-delete-button"))
    expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 }).parentElement!
      .querySelector('[aria-hidden="true"]')).not.toBeNull()
    expect(screen.getByTestId("rune-surface")).toHaveClass("h-full", "w-full")
  })
})
