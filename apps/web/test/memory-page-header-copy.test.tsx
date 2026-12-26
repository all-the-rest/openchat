import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  MEMORY_PAGE_HEADER_COPY_MAX_SEAT,
  MEMORY_PAGE_HEADER_COPY_MIN_SEAT,
  MemoryPage,
  memoryPageHeaderCopySeat,
} from "../src/pages/MemoryPage"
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
    const last = harness.seen.filter((seen) => seen.island === island).at(-1)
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
  description: "Facts the agent remembers about you. You have the final say.",
  seat: 94,
}
const DE = {
  heading: "Gedächtnis",
  description: "Fakten, die sich der Agent über dich merkt. Du hast das letzte Wort.",
  seat: 114,
}

let failLoad = false
const fetchMock = vi.fn()

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderPage(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter initialEntries={["/memory"]}>
          <MemoryPage />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-memory-page-header-copy")
}

function copyHeader() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 1 })
  return heading.parentElement!
}

function copyOverlay() {
  return copyHeader().querySelector('[aria-hidden="true"]')!
}

function copySurface() {
  return document.querySelector('[data-rune-island="openchat-memory-page-header-copy"]')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  failLoad = false
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    if (url === "/api/memory") {
      if (failLoad) return json({ error: { code: "memory_unavailable", message: "down" } }, 500)
      return json({
        facts: [{
          id: "f-1",
          kind: "preference",
          text: "Plain text fact",
          topic: "language",
          trust: "explicit",
          status: "active",
        }],
        audit: [],
        index: "memory index",
      })
    }
    throw new Error(`unexpected request: ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

describe("memory page header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 13 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(6)
    expect([...EN.description].length).toBe(60)
    expect([...DE.heading].length).toBe(10)
    expect([...DE.description].length).toBe(68)
    expect(memoryPageHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(memoryPageHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(MEMORY_PAGE_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(memoryPageHeaderCopySeat("x", "y")).toBe(54)
    expect(memoryPageHeaderCopySeat("", "")).toBe(54)
    expect(memoryPageHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(memoryPageHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(memoryPageHeaderCopySeat("x".repeat(13 * 7), "y")).toBe(234)
    expect(memoryPageHeaderCopySeat("x".repeat(13 * 8), "y")).toBeNull()
    expect(MEMORY_PAGE_HEADER_COPY_MAX_SEAT).toBe(240)
    expect(memoryPageHeaderCopySeat("界".repeat(400), "y")).toBeNull()
  })

  it("passes strict en props and keeps the page frame, links and live regions outside the overlay", async () => {
    renderPage("en")

    expect(copyHeader().parentElement).toHaveClass("mx-auto", "w-full", "max-w-[1100px]", "px-4", "py-6")
    const heading = within(copyHeader()).getByRole("heading", { name: EN.heading, level: 1 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "break-words")
    expect(screen.getByText(EN.description)).toHaveClass("mt-1", "text-sm", "text-muted", "break-words")

    const header = copyHeader()
    expect(header).toHaveClass("relative", "min-h-[var(--memory-page-header-copy-seat)]")
    expect(header.style.getPropertyValue("--memory-page-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyOverlay()
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--memory-page-header-copy-seat)]")
    expect(copySurface()).toHaveClass("h-[var(--memory-page-header-copy-seat)]", "w-full")

    const exportLink = screen.getByTestId("memory-export")
    expect(exportLink).toHaveAttribute("href", "/api/memory/export")
    const notice = screen.getByTestId("memory-data-notice")
    const noticeLink = screen.getByTestId("memory-data-settings-link")
    expect(noticeLink).toHaveAttribute("href", "/settings/data")
    expect(noticeLink).toHaveTextContent("Open data settings")
    const showing = screen.getByTestId("memory-showing")
    expect(showing).toHaveAttribute("role", "status")
    const announcement = screen.getByTestId("memory-jump-announcement")
    expect(announcement).toHaveAttribute("aria-live", "polite")
    for (const element of [exportLink, notice, noticeLink, showing, announcement]) {
      expect(header.contains(element)).toBe(false)
      expect(overlay.contains(element)).toBe(false)
    }

    const row = await screen.findByTestId("memory-row")
    expect(row).toHaveTextContent("Plain text fact")
    expect(overlay.contains(row)).toBe(false)

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-page-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    expect(copySurface()).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 114 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderPage("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(copySurface()).toHaveAttribute("data-rune-instance", "1")
    const heading = screen.getByRole("heading", { name: DE.heading, level: 1 })
    expect(heading).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(heading.parentElement!.style.getPropertyValue("--memory-page-header-copy-seat"))
      .toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-memory-page-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the failed-load alert, retry and empty states outside the overlay", async () => {
    const user = userEvent.setup()
    failLoad = true
    renderPage("en")

    const alert = await screen.findByRole("alert")
    expect(within(alert).getByText("Memory could not be loaded.")).toBeInTheDocument()
    let overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    const retry = screen.getByRole("button", { name: "Retry" })
    expect(overlay.contains(retry)).toBe(false)

    failLoad = false
    await user.click(retry)
    expect(await screen.findByTestId("memory-row")).toBeInTheDocument()
    overlay = copyOverlay()
    expect(overlay.contains(screen.getByTestId("memory-row"))).toBe(false)
    await waitFor(() => expect(screen.queryByTestId("memory-error")).toBeNull())

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-memory-page-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "memory.description": oversized } })
    try {
      expect(memoryPageHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderPage("en")
      const heading = screen.getByRole("heading", { name: EN.heading, level: 1 })
      expect(heading).toBeVisible()
      expect(heading.parentElement).not.toHaveClass("relative")
      expect(heading.parentElement).not.toHaveClass("min-h-[var(--memory-page-header-copy-seat)]")
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(screen.getByTestId("memory-export")).toBeInTheDocument()
      expect(await screen.findByTestId("memory-row")).toBeInTheDocument()
      expect(copySurface()).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "memory.description": EN.description } })
    }
  })
})
