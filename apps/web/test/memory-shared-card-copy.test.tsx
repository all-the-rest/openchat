import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  MEMORY_SHARED_CARD_COPY_MAX_SEAT,
  MEMORY_SHARED_CARD_COPY_MIN_SEAT,
  MemoryDistinctionCards,
  memorySharedCardCopySeat,
} from "../src/pages/memory/MemorySections"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/link.
// Rust tests cover visuals, AA inks, radius and a11y hiding.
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
  heading: "Shared memory",
  body: "Facts stored here are shared with the agent and can be included in new chats. Changing a setting does not rewrite facts that are already saved here.",
  window: "The list below shows the newest loaded facts; older facts may not be loaded.",
  seat: 272,
}
const DE = {
  heading: "Gemeinsames Gedächtnis",
  body: "Hier gespeicherte Fakten werden mit dem Agenten geteilt und können in neue Chats übernommen werden. Eine Einstellung zu ändern, schreibt bereits gespeicherte Fakten hier nicht um.",
  window: "Die Liste unten zeigt die neuesten geladenen Fakten; ältere Fakten fehlen möglicherweise.",
  seat: 332,
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderCards(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <MemoryDistinctionCards />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-memory-shared-card-copy")
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  getI18n("en").load({ en: { "memory.shared.body": EN.body } })
})

describe("memory shared card copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 20*b + 8 + 20*w at 15 heading / 20 body / 20 window columns.
    expect([...EN.heading].length).toBe(13)
    expect([...EN.body].length).toBe(148)
    expect([...EN.window].length).toBe(76)
    expect([...DE.heading].length).toBe(22)
    expect([...DE.body].length).toBe(179)
    expect([...DE.window].length).toBe(89)
    expect(memorySharedCardCopySeat(EN.heading, EN.body, EN.window)).toBe(EN.seat)
    expect(memorySharedCardCopySeat(DE.heading, DE.body, DE.window)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 20 + 8 + 20 = 72 pt, equal to the floor.
    expect(MEMORY_SHARED_CARD_COPY_MIN_SEAT).toBe(72)
    expect(memorySharedCardCopySeat("x", "y", "z")).toBe(72)
    expect(memorySharedCardCopySeat("", "", "")).toBe(72)
    expect(memorySharedCardCopySeat("x", "x".repeat(20 * 17), "y")).toBe(392)
    expect(memorySharedCardCopySeat("x", "x".repeat(20 * 18), "y")).toBeNull()
    expect(memorySharedCardCopySeat("x", "y", "x".repeat(20 * 18))).toBeNull()
    expect(memorySharedCardCopySeat("x".repeat(15 * 18), "y", "z")).toBeNull()
    expect(memorySharedCardCopySeat("x", "x".repeat(1_000), "y")).toBeNull()
    expect(MEMORY_SHARED_CARD_COPY_MAX_SEAT).toBe(400)
  })

  it("passes strict en props and confines the overlay to the shared card copy lines", () => {
    renderCards("en")

    const grid = screen.getByTestId("memory-shared-card").parentElement!
    expect(grid).toHaveClass("mt-4", "grid", "gap-3", "md:grid-cols-3")
    const shared = screen.getByTestId("memory-shared-card")
    expect(shared).toHaveAttribute("aria-label", EN.heading)
    expect(shared).toHaveClass(
      "rounded-row", "border", "border-subtle", "p-3", "relative",
      "min-h-[calc(var(--memory-shared-card-copy-seat)+26px)]",
    )
    expect(shared.style.getPropertyValue("--memory-shared-card-copy-seat")).toBe("272px")
    expect(within(shared).getByRole("heading", { level: 2, name: EN.heading }))
      .toHaveClass("text-sm", "font-semibold", "text-secondary", "break-words")
    expect(screen.getByText(EN.body))
      .toHaveClass("mt-1", "text-sm", "text-muted", "break-words")
    expect(screen.getByText(EN.window))
      .toHaveClass("mt-2", "text-sm", "text-muted", "break-words")

    // Overlay starts at the host p-3 text edge inside the 1 px border, so the
    // host border and rounded-row radius stay sole and the gap-3 gutter and
    // sibling cards are never covered.
    const overlay = shared.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-[12px]", "top-[12px]",
      "h-[var(--memory-shared-card-copy-seat)]",
    )
    expect(overlay).not.toHaveClass("border", "border-subtle", "rounded-row")
    expect(overlay?.querySelector('[data-rune-island="openchat-memory-shared-card-copy"]'))
      .toHaveClass("h-full", "w-full")

    const ownNotes = screen.getByTestId("memory-own-notes-card")
    const context = screen.getByTestId("memory-context-card")
    const link = screen.getByTestId("memory-context-search")
    expect(ownNotes).toHaveAttribute("aria-label", "Agent's own notes")
    expect(context).toHaveAttribute("aria-label", "Conversation context")
    expect(link).toHaveAttribute("href", "/search?scope=all")
    for (const hostEl of [ownNotes, context, link]) {
      expect(shared.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-shared-card-copy",
      props: { headingText: EN.heading, bodyText: EN.body, windowText: EN.window, seat: EN.seat },
    }])
  })

  it("passes German props with the exact 332 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderCards("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, bodyText: EN.body, windowText: EN.window, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))

    const shared = screen.getByTestId("memory-shared-card")
    expect(shared).toHaveAttribute("aria-label", DE.heading)
    expect(shared.style.getPropertyValue("--memory-shared-card-copy-seat")).toBe("332px")
    expect(within(shared).getByRole("heading", { level: 2, name: DE.heading })).toBeVisible()
    expect(screen.getByText(DE.body)).toBeVisible()
    expect(screen.getByText(DE.window)).toBeVisible()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-memory-shared-card-copy",
      props: { headingText: DE.heading, bodyText: DE.body, windowText: DE.window, seat: DE.seat },
    })
  })

  it("keeps the context search link focusable and host-owned", async () => {
    const user = userEvent.setup()
    renderCards("de")
    const overlay = screen.getByTestId("memory-shared-card").querySelector('[aria-hidden="true"]')!
    expect(overlay.querySelectorAll("a, button, input, [tabindex]").length).toBe(0)

    const link = screen.getByTestId("memory-context-search")
    await user.tab()
    // The link is the only tab stop in the cards grid.
    expect(link).toHaveFocus()
    expect(overlay.contains(link)).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-shared-card-copy",
      props: { headingText: DE.heading, bodyText: DE.body, windowText: DE.window, seat: DE.seat },
    }])
  })

  it("omits the island above the cap and keeps visible break-words DOM copy", () => {
    const oversized = "x".repeat(20 * 18)
    getI18n("en").load({ en: { "memory.shared.body": oversized } })
    expect(memorySharedCardCopySeat(EN.heading, oversized, EN.window)).toBeNull()

    renderCards("en")
    const shared = screen.getByTestId("memory-shared-card")
    expect(within(shared).getByRole("heading", { level: 2, name: EN.heading })).toBeVisible()
    expect(screen.getByText(oversized)).toHaveClass("break-words")
    expect(screen.getByText(EN.window)).toHaveClass("break-words")
    expect(shared).toHaveClass("rounded-row", "border", "border-subtle", "p-3")
    expect(shared).not.toHaveClass("relative")
    expect(shared).not.toHaveClass("min-h-[calc(var(--memory-shared-card-copy-seat)+26px)]")
    expect(shared.style.getPropertyValue("--memory-shared-card-copy-seat")).toBe("")
    expect(shared.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(copyIsland()).toEqual([])
    expect(screen.getByTestId("memory-context-search")).toHaveAttribute("href", "/search?scope=all")
  })
})
