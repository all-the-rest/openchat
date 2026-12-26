import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { useI18n } from "../src/i18n/provider"
import { getI18n } from "../src/i18n"
import {
  SEARCH_NO_SOURCES_COPY_MAX_SEAT,
  SEARCH_NO_SOURCES_COPY_MIN_SEAT,
  searchNoSourcesCopySeat,
} from "../src/search/SearchPage"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderSearch, response } from "./search-helpers"

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  listSessions: vi.fn(async () => []),
  setSessionFlags: vi.fn(async () => undefined),
}))

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track each mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/api/client", () => ({ api: mocks }))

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

const EN_NOTE = "No source is available for this query."
const DE_NOTE = "Für diese Suche ist keine Quelle verfügbar."
const ISLAND = "openchat-search-no-sources-copy"

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function islandEntries() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function noSourcesFrame() {
  const note = screen.getByText(EN_NOTE, { selector: "p" })
  return { note, wrapper: note.parentElement as HTMLElement }
}

beforeEach(() => {
  mocks.search.mockReset()
  mocks.search.mockResolvedValue(response({ available: [], groups: [] }))
  mocks.listSessions.mockReset()
  mocks.listSessions.mockResolvedValue([])
  mocks.setSessionFlags.mockReset()
  mocks.setSessionFlags.mockResolvedValue(undefined)
  harness.seen.length = 0
  harness.nextInstance = {}
})

describe("search no sources copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(38)
    expect([...DE_NOTE].length).toBe(43)
    expect(searchNoSourcesCopySeat(EN_NOTE)).toBe(40)
    expect(searchNoSourcesCopySeat(DE_NOTE)).toBe(60)
    expect(SEARCH_NO_SOURCES_COPY_MIN_SEAT).toBe(20)
    expect(SEARCH_NO_SOURCES_COPY_MAX_SEAT).toBe(160)
    expect(searchNoSourcesCopySeat("x")).toBe(20)
    expect(searchNoSourcesCopySeat("")).toBe(20)
    expect(searchNoSourcesCopySeat("x".repeat(20 * 8))).toBe(160)
    expect(searchNoSourcesCopySeat("x".repeat(20 * 9))).toBeNull()
    expect(searchNoSourcesCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("mounts one strictly-propped island with its exact seat var and overlay", async () => {
    renderSearch("/search?scope=all&q=alpha")

    const { note, wrapper } = await waitFor(() => noSourcesFrame())
    expect(note).toHaveClass("text-sm", "text-muted", "break-words")
    expect(wrapper).toHaveClass("relative", "min-h-[var(--search-no-sources-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--search-no-sources-copy-seat")).toBe("40px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--search-no-sources-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--search-no-sources-copy-seat)]", "w-full")
    for (const source of ["chats", "workspace", "web", "apps"]) {
      const checkbox = screen.getByTestId(`search-source-${source}`)
      expect(checkbox).toBeDisabled()
      expect(checkbox).not.toBeChecked()
    }
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`)).toHaveLength(1)
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { noteText: EN_NOTE, seat: 40 } },
    ])
    expect(Object.keys(islandEntries()[0]!.props)).toEqual(["noteText", "seat"])
  })

  it("keeps the page frame, search form, source fieldset and hints outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.search.mockResolvedValue(
      response({
        available: ["chats", "workspace", "web", "apps"],
        groups: [
          {
            source: "chats",
            state: "ok",
            total: 1,
            hits: [{ source: "chats", id: "chat-ses_1", title: "Alpha chat", sessionID: "ses_1" }],
          },
        ],
      }),
    )
    renderSearch("/search?scope=all&q=alpha")
    await screen.findByRole("link", { name: /^Alpha chat$/ })

    const form = screen.getByRole("search")
    const input = screen.getByLabelText("Search term")
    const fieldset = screen.getByRole("group", { name: "Sources" })
    const legend = screen.getByText("Sources")
    expect(input).toHaveFocus()
    expect(input).toHaveAttribute("maxlength", "200")
    expect(screen.getByRole("heading", { name: "Search", level: 1 })).toBeInTheDocument()
    expect(screen.getByText("One query across chats, workspace, web and apps."))
      .toHaveClass("text-sm", "text-muted")
    expect(fieldset.tagName).toBe("FIELDSET")
    expect(legend.tagName).toBe("LEGEND")
    expect(screen.getByTestId("search-source-chats")).toBeChecked()
    expect(screen.getByTestId("search-source-web")).toBeEnabled()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()

    // ArrowDown from the input focuses the first result, untouched by any island.
    const hit = screen.getByRole("link", { name: /^Alpha chat$/ })
    input.focus()
    await user.keyboard("{ArrowDown}")
    expect(document.activeElement).toBe(hit)

    // Half-typed query shows webHint without the no-sources note.
    await user.clear(input)
    await user.type(input, "beta")
    expect(await screen.findByText("Web is searched when you press Enter."))
      .toHaveClass("mt-1", "text-xs", "text-muted")
    expect(screen.queryByText(EN_NOTE)).not.toBeInTheDocument()
    expect(islandEntries()).toEqual([])
  })

  it("keeps the unarchiveFailed alert outside the island overlay", async () => {
    const user = userEvent.setup()
    mocks.setSessionFlags.mockRejectedValueOnce(new Error("boom"))
    mocks.search.mockResolvedValue(
      response({
        available: ["chats"],
        groups: [
          {
            source: "chats",
            state: "ok",
            total: 1,
            hits: [
              {
                source: "chats",
                id: "chat-ses_9",
                title: "Alpha archived chat",
                sessionID: "ses_9",
                archived: true,
              },
            ],
          },
        ],
      }),
    )
    renderSearch("/search?scope=all&q=alpha")

    const button = await screen.findByTestId("search-unarchive")
    await user.click(button)
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("The chat could not be unarchived.")
    expect(alert).toHaveClass("text-sm", "text-error")
    expect(alert.closest('[aria-hidden="true"]')).toBeNull()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("passes German props with the exact 60 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderSearch("/search?scope=all&q=alpha", <LocaleSwitch />)
    await waitFor(() => noSourcesFrame())
    expect(islandEntries().at(-1)?.props).toEqual({ noteText: EN_NOTE, seat: 40 })

    await user.click(screen.getByTestId("switch-locale"))
    const deNote = await screen.findByText(DE_NOTE, { selector: "p" })
    expect(deNote).toHaveClass("text-sm", "text-muted", "break-words")
    expect(deNote.parentElement!.style.getPropertyValue("--search-no-sources-copy-seat"))
      .toBe("60px")
    expect(document.querySelectorAll(`[data-rune-island="${ISLAND}"]`))
      .toHaveLength(1)
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(islandEntries()).toEqual([
      { instance: 1, island: ISLAND, props: { noteText: EN_NOTE, seat: 40 } },
      { instance: 1, island: ISLAND, props: { noteText: DE_NOTE, seat: 60 } },
    ])
    for (const entry of islandEntries()) {
      expect(Object.keys(entry.props)).toEqual(["noteText", "seat"])
    }
  })

  it("omits the island above the cap and keeps the visible break-words DOM note", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 9)
    i18n.load({ en: { "search.noSources": oversized } })
    try {
      expect(searchNoSourcesCopySeat(oversized)).toBeNull()
      renderSearch("/search?scope=all&q=alpha")
      const note = await screen.findByText(oversized, { selector: "p" })
      expect(note).toHaveClass("text-sm", "text-muted", "break-words")
      const wrapper = note.parentElement as HTMLElement
      expect(wrapper).not.toHaveClass(
        "relative", "min-h-[var(--search-no-sources-copy-seat)]",
      )
      expect(wrapper.style.getPropertyValue("--search-no-sources-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(islandEntries()).toEqual([])
    } finally {
      i18n.load({ en: { "search.noSources": EN_NOTE } })
    }
  })

  it("does not mount the island for the idle prompt or ready results branch", async () => {
    const idle = renderSearch("/search?scope=all")
    expect(screen.getByText("Type a search term.")).toHaveClass("py-6", "text-sm", "text-muted")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    idle.unmount()

    mocks.search.mockResolvedValue(response())
    renderSearch("/search?scope=all&q=alpha")
    expect(await screen.findByText("3 found for “alpha”.")).toBeInTheDocument()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(islandEntries()).toEqual([])
  })
})
