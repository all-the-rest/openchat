import type { SearchResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  SEARCH_IDLE_PROMPT_COPY_MAX_SEAT,
  SEARCH_IDLE_PROMPT_COPY_MIN_SEAT,
  SearchResults,
  type SearchResultsProps,
  searchIdlePromptCopySeat,
} from "../src/search/SearchResults"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track each mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, mirrored py-6 padding, AA inks and a11y hiding.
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

const EN_PROMPT = "Type a search term."
const DE_PROMPT = "Gib einen Suchbegriff ein."
const ISLAND = "openchat-search-idle-prompt-copy"
const W15_ISLAND = "openchat-search-disabled-hint-copy"

function readyResponse(): SearchResponse {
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
    query?: string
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
          query={options.query ?? "alpha"}
          onRetry={options.onRetry ?? vi.fn()}
        />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function islandEntries() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function promptParts(prompt = EN_PROMPT) {
  const p = screen.getByText(prompt, { selector: "p" })
  return { prompt: p, wrapper: p.parentElement as HTMLElement }
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = {}
})

afterEach(() => {
  delete document.documentElement.dataset.motion
})

describe("search idle prompt copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 48 + 20*lines over 20 conservative code-point columns.
    expect([...EN_PROMPT].length).toBe(19)
    expect([...DE_PROMPT].length).toBe(26)
    expect(searchIdlePromptCopySeat(EN_PROMPT)).toBe(68)
    expect(searchIdlePromptCopySeat(DE_PROMPT)).toBe(88)
    expect(SEARCH_IDLE_PROMPT_COPY_MIN_SEAT).toBe(68)
    expect(SEARCH_IDLE_PROMPT_COPY_MAX_SEAT).toBe(200)
    expect(searchIdlePromptCopySeat("x")).toBe(68)
    expect(searchIdlePromptCopySeat("")).toBe(68)
    expect(searchIdlePromptCopySeat("x".repeat(20 * 7))).toBe(188)
    expect(searchIdlePromptCopySeat("x".repeat(20 * 8))).toBeNull()
    expect(searchIdlePromptCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("mounts one strictly-propped island only in the idle branch", () => {
    renderResults(null, { status: "idle" })
    const { prompt, wrapper } = promptParts()

    expect(prompt).toHaveClass("py-6", "text-sm", "text-muted", "break-words")
    expect(wrapper).toHaveClass("relative", "min-h-[var(--search-idle-prompt-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--search-idle-prompt-copy-seat")).toBe("68px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--search-idle-prompt-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--search-idle-prompt-copy-seat)]", "w-full")
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(1)
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { promptText: EN_PROMPT, seat: 68 } },
    ])
  })

  it("also mounts in the empty-query idle branch with the same props", () => {
    renderResults(null, { status: "ready", query: "   " })
    expect(promptParts().wrapper.style.getPropertyValue("--search-idle-prompt-copy-seat"))
      .toBe("68px")
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { promptText: EN_PROMPT, seat: 68 } },
    ])
  })

  it("passes German props with the exact 88 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderResults(null, { status: "idle", withSwitch: true })
    expect(islandEntries().at(-1)?.props).toEqual({ promptText: EN_PROMPT, seat: 68 })

    await user.click(screen.getByTestId("switch-locale"))
    const { prompt, wrapper } = promptParts(DE_PROMPT)
    expect(prompt).toHaveClass("py-6", "text-sm", "text-muted", "break-words")
    expect(wrapper.style.getPropertyValue("--search-idle-prompt-copy-seat")).toBe("88px")
    expect(wrapper.querySelector('[aria-hidden="true"]')).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--search-idle-prompt-copy-seat)]",
    )
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`))
      .toHaveLength(1)
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { promptText: EN_PROMPT, seat: 68 } },
      { instance: 1, island: ISLAND, props: { promptText: DE_PROMPT, seat: 88 } },
    ])
    for (const entry of islandEntries()) {
      expect(Object.keys(entry.props)).toEqual(["promptText", "seat"])
    }
  })

  it("keeps loading, error/retry and ready branches outside the idle overlay", async () => {
    const onRetry = vi.fn()
    const { rerender } = renderResults(null, { status: "loading", onRetry })
    expect(document.querySelector('[aria-hidden="true"]')).toBeInTheDocument()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    rerender(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ResultsFrame status="error" response={null} query="alpha" onRetry={onRetry} />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(screen.getByRole("alert")).toHaveTextContent("The search failed.")
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    rerender(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ResultsFrame status="ready" response={readyResponse()} query="alpha" onRetry={onRetry} />
        </MemoryRouter>
      </I18nProvider>,
    )
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite")
    expect(screen.getByRole("status")).toHaveTextContent("1 found for “alpha”.")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    // The W15 disabled-hint island in the same host stays independent.
    expect(document.querySelector(`[data-rune-island="${W15_ISLAND}"]`)).toBeInTheDocument()
    expect(islandEntries()).toEqual([])
  })

  it("preserves ArrowDown/ArrowUp navigation across [data-search-result] links", async () => {
    const user = userEvent.setup()
    renderResults(readyResponse())
    const first = screen.getByRole("link", { name: "Alpha chat" })
    first.focus()
    expect(first).toHaveFocus()

    await user.keyboard("{ArrowDown}")
    expect(first).toHaveFocus()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM prompt", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 8)
    i18n.load({ en: { "search.prompt": oversized } })
    try {
      expect(searchIdlePromptCopySeat(oversized)).toBeNull()
      renderResults(null, { status: "idle" })
      const { prompt, wrapper } = promptParts(oversized)
      expect(prompt).toHaveClass("py-6", "text-sm", "text-muted", "break-words")
      expect(wrapper).not.toHaveClass(
        "relative", "min-h-[var(--search-idle-prompt-copy-seat)]",
      )
      expect(wrapper.style.getPropertyValue("--search-idle-prompt-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(islandEntries()).toEqual([])
    } finally {
      i18n.load({ en: { "search.prompt": EN_PROMPT } })
    }
  })
})
