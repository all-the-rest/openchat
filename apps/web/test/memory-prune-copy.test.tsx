import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  MEMORY_PRUNE_COPY_MAX_SEAT,
  MEMORY_PRUNE_COPY_MIN_SEAT,
  MemoryPruneSection,
  memoryPruneCopySeat,
} from "../src/pages/memory/MemoryPruneSection"

const harness = vi.hoisted(() => ({
  request: vi.fn(),
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

vi.mock("../src/api/transport", () => ({ request: harness.request }))

// jsdom has no wasm: record the island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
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
  heading: "Prune preview",
  note: "Preview never deletes facts. Applying a prune asks for confirmation, removes the listed candidates and cannot be undone here.",
  reminder: "Weekly prune check: no prune preview has been run in the last 7 days. Preview candidates to see what can be pruned.",
  seat: 312,
  seatNoReminder: 164,
}
const DE = {
  heading: "Aufräum-Vorschau",
  note: "Die Vorschau löscht niemals Fakten. Das Anwenden eines Aufräumvorgangs verlangt eine Bestätigung, entfernt die aufgeführten Kandidaten und kann hier nicht rückgängig gemacht werden.",
  reminder: "Wöchentliche Aufräum-Prüfung: In den letzten 7 Tagen wurde keine Aufräum-Vorschau ausgeführt. Zeige Kandidaten an, um zu sehen, was aufgeräumt werden kann.",
  seat: 432,
  seatNoReminder: 244,
}

const CANDIDATE = {
  id: "f-old", kind: "preference", topic: "drinks", text: "Old fact",
  score: 2, createdAt: "2026-01-01", reason: "superseded",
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
      <MemoryPruneSection onApplied={vi.fn()} />
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-memory-prune-copy")
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  harness.request.mockReset()
  harness.request.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/memory/prune-preview" && init?.method === "POST") {
      return { candidates: [CANDIDATE], candidatesTotal: 1, truncated: false }
    }
    if (url === "/api/memory/prune" && init?.method === "POST") {
      return { ok: true, removed: [CANDIDATE.id] }
    }
    throw new Error(`unexpected request: ${init?.method} ${url}`)
  })
})

describe("memory prune copy island (#165, #261)", () => {
  it("computes exact host seats for en/de with and without the reminder, the floor and the cap", () => {
    // 20*t + 4 + 20*n + (reminder ? 8 + 20*r : 0) at 18 conservative columns.
    expect([...EN.heading].length).toBe(13)
    expect([...EN.note].length).toBe(125)
    expect([...EN.reminder].length).toBe(115)
    expect([...DE.heading].length).toBe(16)
    expect([...DE.note].length).toBe(181)
    expect([...DE.reminder].length).toBe(155)
    expect(memoryPruneCopySeat(EN.heading, EN.note, EN.reminder)).toBe(EN.seat)
    expect(memoryPruneCopySeat(EN.heading, EN.note, null)).toBe(EN.seatNoReminder)
    expect(memoryPruneCopySeat(DE.heading, DE.note, DE.reminder)).toBe(DE.seat)
    expect(memoryPruneCopySeat(DE.heading, DE.note, null)).toBe(DE.seatNoReminder)
    expect(memoryPruneCopySeat("x", "x", null)).toBe(44)
    expect(memoryPruneCopySeat("", "", null)).toBe(44)
    expect(memoryPruneCopySeat("x", "x", "x")).toBe(72)
    // The 24 pt floor is defensive below the formula's 44 pt minimum.
    expect(MEMORY_PRUNE_COPY_MIN_SEAT).toBe(24)
    expect(memoryPruneCopySeat("x", "x".repeat(18 * 21), null)).toBe(444)
    expect(memoryPruneCopySeat("x", "x".repeat(18 * 22), null)).toBeNull()
    expect(memoryPruneCopySeat("x", "x".repeat(18 * 20), "x".repeat(18 * 2))).toBeNull()
    expect(MEMORY_PRUNE_COPY_MAX_SEAT).toBe(460)
  })

  it("passes strict en props and keeps the host frame, status focus park, buttons and table", async () => {
    const user = userEvent.setup()
    renderSection("en")

    const section = screen.getByTestId("memory-prune")
    expect(section).toHaveClass("mt-8", "rounded-row", "border", "border-subtle", "p-3")
    const heading = within(section).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("break-words", "text-sm", "font-semibold", "text-secondary")
    expect(screen.getByText(EN.note)).toHaveClass("mt-1", "break-words", "text-sm", "text-muted")
    expect(screen.getByTestId("memory-prune-reminder")).toHaveTextContent(EN.reminder)
    expect(screen.getByTestId("memory-prune-reminder"))
      .toHaveClass("mt-2", "break-words", "text-sm", "text-secondary")

    // Only the h2 + note + reminder copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--memory-prune-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--memory-prune-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--memory-prune-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-memory-prune-copy"]'))
      .toHaveClass("h-[var(--memory-prune-copy-seat)]", "w-full")
    for (const hostEl of [
      screen.getByTestId("memory-prune-status"),
      screen.getByTestId("memory-prune-preview"),
    ]) {
      expect(copyBox.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    const status = screen.getByTestId("memory-prune-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveAttribute("tabindex", "-1")
    expect(status).toHaveClass("sr-only")

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-prune-copy",
      props: { headingText: EN.heading, noteText: EN.note, reminderText: EN.reminder, seat: EN.seat },
    }])

    await user.click(screen.getByTestId("memory-prune-preview"))
    const candidate = await screen.findByTestId("memory-prune-candidate")
    expect(candidate).toHaveTextContent("f-old")
    expect(screen.getByRole("region", { name: EN.heading })).toHaveAttribute("tabindex", "0")
    expect(overlay!.contains(screen.getByTestId("memory-prune-apply"))).toBe(false)
    expect(overlay!.contains(screen.getByRole("region", { name: EN.heading }))).toBe(false)
  })

  it("updates props and CSS seat on the SAME island when the reminder toggles, leaving focus park untouched", async () => {
    const user = userEvent.setup()
    let releasePreview!: (value: unknown) => void
    harness.request.mockImplementationOnce(
      () => new Promise((resolve) => { releasePreview = resolve }),
    )
    renderSection("en")
    const surface = screen.getByTestId("rune-surface")
    expect(surface).toHaveAttribute("data-rune-instance", "1")
    const copyBox = screen.getByRole("heading", { name: EN.heading, level: 2 }).parentElement!
    expect(copyBox.style.getPropertyValue("--memory-prune-copy-seat")).toBe(`${EN.seat}px`)

    await user.click(screen.getByTestId("memory-prune-preview"))
    // Focus parks on the always-mounted sr-only status region while loading.
    expect(document.activeElement).toBe(screen.getByTestId("memory-prune-status"))
    expect(screen.getByTestId("memory-prune-status")).toHaveTextContent("")
    expect(screen.getByTestId("memory-prune-preview")).toBeDisabled()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")

    releasePreview({ candidates: [CANDIDATE], candidatesTotal: 1, truncated: false })
    await screen.findByTestId("memory-prune-candidate")

    // The preview remembers the run and clears reminderDue: one RuneSurface
    // instance receives new props (reminderText null, seat 164) via apply_props.
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.queryByTestId("memory-prune-reminder")).not.toBeInTheDocument()
    expect(copyBox.style.getPropertyValue("--memory-prune-copy-seat")).toBe(`${EN.seatNoReminder}px`)
    expect(copyIsland()).toEqual([
      { instance: 1, island: "openchat-memory-prune-copy", props: {
        headingText: EN.heading, noteText: EN.note, reminderText: EN.reminder, seat: EN.seat,
      } },
      { instance: 1, island: "openchat-memory-prune-copy", props: {
        headingText: EN.heading, noteText: EN.note, reminderText: null, seat: EN.seatNoReminder,
      } },
    ])
    // Focus settles back to the Preview button and the live status stays host-owned.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("memory-prune-preview")))
    expect(screen.getByTestId("memory-prune-status"))
      .toHaveTextContent("Prune preview finished: 1 candidate.")
    expect(copyBox.contains(screen.getByTestId("memory-prune-status"))).toBe(false)
  })

  it("passes German props with the exact 432 pt seat and toggles to 244 pt on one mount", async () => {
    const user = userEvent.setup()
    renderSection("de")
    expect(screen.getByTestId("memory-prune-reminder")).toHaveTextContent(DE.reminder)
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--memory-prune-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-prune-copy",
      props: { headingText: DE.heading, noteText: DE.note, reminderText: DE.reminder, seat: DE.seat },
    }])

    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.queryByTestId("memory-prune-reminder")).not.toBeInTheDocument()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--memory-prune-copy-seat")).toBe(`${DE.seatNoReminder}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-memory-prune-copy",
      props: { headingText: DE.heading, noteText: DE.note, reminderText: null, seat: DE.seatNoReminder },
    })
  })

  it("updates localized props on the same island when the locale changes", async () => {
    const user = userEvent.setup()
    renderSection("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, noteText: EN.note, reminderText: EN.reminder, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-memory-prune-copy",
      props: { headingText: DE.heading, noteText: DE.note, reminderText: DE.reminder, seat: DE.seat },
    })
  })

  it("keeps confirm/cancel, apply body and result host-owned", async () => {
    const user = userEvent.setup()
    renderSection("en")
    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    await user.click(screen.getByTestId("memory-prune-apply"))
    const panel = screen.getByTestId("memory-prune-apply-panel")
    expect(screen.getByTestId("memory-prune-apply-confirm")).toHaveFocus()
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))
    expect(await screen.findByTestId("memory-prune-result"))
      .toHaveTextContent("Prune applied: 1 fact removed.")
    const body = harness.request.mock.calls.find(([url]) => url === "/api/memory/prune")?.[1]?.body
    expect(JSON.parse(String(body))).toEqual({ confirm: true, superseded: true })
    expect(panel.contains(screen.getByTestId("rune-surface"))).toBe(false)
    expect(copyIsland()).toHaveLength(2)
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(18 * 22)
    i18n.load({ en: { "memory.prune.note": oversized } })
    try {
      expect(memoryPruneCopySeat(EN.heading, oversized, EN.reminder)).toBeNull()
      renderSection("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(screen.getByTestId("memory-prune-preview")).toBeVisible()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "memory.prune.note": EN.note } })
    }
  })
})
