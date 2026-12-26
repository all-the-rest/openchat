import type { SearchResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  SEARCH_DISABLED_HINT_COPY_MAX_SEAT,
  SEARCH_DISABLED_HINT_COPY_MIN_SEAT,
  SearchResults,
  type SearchResultsProps,
  searchDisabledHintCopySeat,
} from "../src/search/SearchResults"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track each mounted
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

const EN_HINT = "This source is not configured on the host and was not queried."
const DE_HINT = "Diese Quelle ist auf dem Host nicht eingerichtet und wurde nicht abgefragt."
const ISLAND = "openchat-search-disabled-hint-copy"

/** Two disabled groups plus ok/failed groups, with hits on one disabled group. */
function multiDisabledResponse(): SearchResponse {
  return {
    query: "alpha",
    available: ["chats", "workspace"],
    groups: [
      {
        source: "chats",
        state: "ok",
        total: 1,
        hits: [
          { source: "chats", id: "chat-ses_1", title: "Alpha chat", sessionID: "ses_1" },
        ],
      },
      { source: "workspace", state: "disabled", total: 0, hits: [] },
      {
        source: "apps",
        state: "disabled",
        total: 1,
        hits: [
          { source: "apps", id: "app-a1", title: "Alpha app", app: "alpha-mcp" },
        ],
      },
      { source: "web", state: "failed", total: 0, hits: [] },
    ],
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

function ResultsFrame(props: SearchResultsProps) {
  const resultsRef = useRef<HTMLDivElement | null>(null)
  return <SearchResults {...props} resultsRef={resultsRef} />
}

function renderResults(
  response: SearchResponse | null,
  options: {
    locale?: "en" | "de"
    status?: SearchResultsProps["status"]
    withSwitch?: boolean
    onRetry?: () => void
  } = {},
) {
  return render(
    <I18nProvider initialLocale={options.locale ?? "en"}>
      {options.withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <ResultsFrame
          status={options.status ?? "ready"}
          response={response}
          query="alpha"
          onRetry={options.onRetry ?? vi.fn()}
        />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function islandEntries() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function hintWrapper(index: number, hint = EN_HINT) {
  const hintEl = screen.getAllByText(hint, { selector: "p" })[index]!
  return { hint: hintEl, wrapper: hintEl.parentElement as HTMLElement }
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = {}
})

afterEach(() => {
  delete document.documentElement.dataset.motion
})

describe("search disabled hint copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns.
    expect([...EN_HINT].length).toBe(62)
    expect([...DE_HINT].length).toBe(75)
    expect(searchDisabledHintCopySeat(EN_HINT)).toBe(51)
    expect(searchDisabledHintCopySeat(DE_HINT)).toBe(68)
    expect(SEARCH_DISABLED_HINT_COPY_MIN_SEAT).toBe(17)
    expect(SEARCH_DISABLED_HINT_COPY_MAX_SEAT).toBe(160)
    expect(searchDisabledHintCopySeat("x")).toBe(17)
    expect(searchDisabledHintCopySeat("")).toBe(17)
    expect(searchDisabledHintCopySeat("x".repeat(22 * 9))).toBe(153)
    expect(searchDisabledHintCopySeat("x".repeat(22 * 10))).toBeNull()
    expect(searchDisabledHintCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("mounts one strictly-propped island per disabled group with its own seat var", () => {
    renderResults(multiDisabledResponse())

    const container = screen.getByRole("status").parentElement as HTMLElement
    expect(container).toHaveClass("flex", "flex-col", "gap-6")
    expect(container).toHaveAttribute("aria-busy", "false")
    expect(screen.getByRole("status")).toHaveTextContent("2 found for “alpha”.")

    // Exactly two disabled groups: workspace and apps.
    const hints = screen.getAllByText(EN_HINT, { selector: "p" })
    expect(hints).toHaveLength(2)
    const sections = hints.map((hint) => hint.closest("section") as HTMLElement)
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual([
      "Workspace",
      "Apps",
    ])
    for (const section of sections) {
      expect(section).toHaveClass("flex", "flex-col", "gap-2")
    }

    const wrappers = [0, 1].map((index) => hintWrapper(index))
    for (const { hint, wrapper } of wrappers) {
      expect(hint).toHaveClass("text-xs", "text-muted", "break-words")
      expect(wrapper).toHaveClass("relative", "min-h-[var(--search-disabled-hint-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--search-disabled-hint-copy-seat")).toBe("51px")
      const overlay = wrapper.querySelector('[aria-hidden="true"]')
      expect(overlay).toHaveClass(
        "pointer-events-none", "absolute", "inset-x-0", "top-0",
        "h-[var(--search-disabled-hint-copy-seat)]",
      )
      expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
        .toHaveClass("h-[var(--search-disabled-hint-copy-seat)]", "w-full")
    }
    // Each instance has its own seat var on its own wrapper and distinct instance id.
    expect(wrappers[0]!.wrapper).not.toBe(wrappers[1]!.wrapper)
    const surfaces = document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)
    expect(surfaces).toHaveLength(2)
    expect(surfaces[0]!.getAttribute("data-rune-instance")).not.toBe(
      surfaces[1]!.getAttribute("data-rune-instance"),
    )
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
      { instance: 2, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
    ])
  })

  it("keeps the group heading, status spans and hit links outside the overlay", () => {
    renderResults(multiDisabledResponse())
    const chats = screen.getByRole("heading", { name: "Chats", level: 2 }).closest("section")!
    const workspace = screen.getByRole("heading", { name: "Workspace", level: 2 }).closest("section")!
    const apps = screen.getByRole("heading", { name: "Apps", level: 2 }).closest("section")!
    const web = screen.getByRole("heading", { name: "Web", level: 2 }).closest("section")!

    expect(chats.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(web.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(screen.getByText("1 found")).toBeInTheDocument()
    expect(screen.getAllByText("Not configured")).toHaveLength(2)
    expect(screen.getByText("Search failed")).toBeInTheDocument()

    const hit = screen.getByRole("link", { name: "Alpha chat" })
    expect(hit).toHaveAttribute("href", "/c/ses_1")
    expect(hit).toHaveAttribute("data-search-result")
    const appHit = screen.getByRole("link", { name: /Alpha app/ })
    expect(appHit).toHaveAttribute("href", "/apps")
    expect(appHit).toHaveAttribute("data-search-result")
    const disabledStatuses = screen.getAllByText("Not configured")
    expect(disabledStatuses).toHaveLength(2)

    for (const { wrapper } of [hintWrapper(0), hintWrapper(1)]) {
      const overlay = wrapper.querySelector('[aria-hidden="true"]')!
      for (const hostEl of [
        workspace.querySelector("h2")!,
        apps.querySelector("h2")!,
        ...disabledStatuses,
        hit,
        appHit,
      ]) {
        expect(wrapper.contains(hostEl)).toBe(false)
        expect(overlay.contains(hostEl)).toBe(false)
      }
    }
  })

  it("preserves ArrowDown/ArrowUp navigation across [data-search-result] links", async () => {
    const user = userEvent.setup()
    renderResults(multiDisabledResponse())
    const first = screen.getByRole("link", { name: "Alpha chat" })
    const second = screen.getByRole("link", { name: /Alpha app/ })
    first.focus()
    expect(first).toHaveFocus()

    await user.keyboard("{ArrowDown}")
    expect(second).toHaveFocus()
    await user.keyboard("{ArrowUp}")
    expect(first).toHaveFocus()
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
      { instance: 2, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
    ])
  })

  it("passes German props with the exact 68 pt seat and updates the same instances on a locale switch", async () => {
    const user = userEvent.setup()
    renderResults(multiDisabledResponse(), { withSwitch: true })
    expect(islandEntries().at(-1)?.props).toEqual({ hintText: EN_HINT, seat: 51 })

    await user.click(screen.getByTestId("switch-locale"))
    const hints = screen.getAllByText(DE_HINT, { selector: "p" })
    expect(hints).toHaveLength(2)
    for (const hint of hints) {
      expect(hint).toHaveClass("text-xs", "text-muted", "break-words")
      expect(hint.parentElement!.style.getPropertyValue("--search-disabled-hint-copy-seat"))
        .toBe("68px")
    }
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(2)
    expect([...document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)]
      .map((el) => el.getAttribute("data-rune-instance"))).toEqual(["1", "2"])
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
      { instance: 2, island: ISLAND, props: { hintText: EN_HINT, seat: 51 } },
      { instance: 1, island: ISLAND, props: { hintText: DE_HINT, seat: 68 } },
      { instance: 2, island: ISLAND, props: { hintText: DE_HINT, seat: 68 } },
    ])
    for (const entry of islandEntries()) {
      expect(Object.keys(entry.props)).toEqual(["hintText", "seat"])
    }
  })

  it("keeps the idle, loading and error/retry branches outside the overlay", async () => {
    const onRetry = vi.fn()
    const { rerender } = renderResults(null, { status: "idle", onRetry })
    expect(screen.getByText("Type a search term.")).toHaveClass("py-6")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    rerender(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ResultsFrame
            status="loading"
            response={null}
            query="alpha"
            onRetry={onRetry}
          />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(document.querySelector('[aria-hidden="true"]')).toBeInTheDocument()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    rerender(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ResultsFrame
            status="error"
            response={null}
            query="alpha"
            onRetry={onRetry}
          />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(screen.getByRole("alert")).toHaveTextContent("The search failed.")
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM hint", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(22 * 10)
    i18n.load({ en: { "search.disabledHint": oversized } })
    try {
      expect(searchDisabledHintCopySeat(oversized)).toBeNull()
      renderResults(multiDisabledResponse())
      const hints = screen.getAllByText(oversized, { selector: "p" })
      expect(hints).toHaveLength(2)
      for (const hint of hints) {
        expect(hint).toHaveClass("text-xs", "text-muted", "break-words")
        const wrapper = hint.parentElement as HTMLElement
        expect(wrapper).not.toHaveClass(
          "relative", "min-h-[var(--search-disabled-hint-copy-seat)]",
        )
        expect(wrapper.style.getPropertyValue("--search-disabled-hint-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      }
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(islandEntries()).toEqual([])
    } finally {
      i18n.load({ en: { "search.disabledHint": EN_HINT } })
    }
  })
})
