import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryArchiveResult, MemoryFact } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Follow-up #102: explicit full-store archive search from `/memory`. Covers
 * query construction, loading/error/retry, result/warning rendering, exit
 * back to the loaded window, filter re-query and German labels.
 */
const fetchMock = vi.fn()
let loaded: { facts: MemoryFact[]; audit: unknown[]; index: string }
let searchResults: MemoryArchiveResult[]
let searchFailure: boolean
let holdSearch: boolean
let releaseSearch: (() => void) | null

function fact(overrides: Partial<MemoryFact> & { id: string }): MemoryFact {
  return {
    kind: "preference",
    text: "Plain fact",
    topic: "general",
    tags: [],
    source: {},
    trust: "explicit",
    status: "active",
    supersedes: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    lastConfirmedAt: "2026-01-01T00:00:00.000Z",
    checksum: "sum",
    ...overrides,
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function archiveResult(facts: MemoryFact[], extra: Partial<MemoryArchiveResult> = {}): MemoryArchiveResult {
  return {
    facts,
    total: facts.length,
    offset: 0,
    limit: 100,
    truncated: false,
    scanTruncated: false,
    ...extra,
  }
}

beforeEach(() => {
  loaded = {
    facts: [
      fact({ id: "f-loaded", text: "Loaded window fact" }),
      fact({ id: "f-second", kind: "decision", text: "Second loaded fact" }),
    ],
    audit: [],
    index: "memory index",
  }
  searchResults = []
  searchFailure = false
  holdSearch = false
  releaseSearch = null
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/memory" && method === "GET") return json(loaded)
    if (url.startsWith("/api/memory/search") && method === "GET") {
      if (holdSearch) {
        await new Promise<void>((resolve) => { releaseSearch = resolve })
      }
      if (searchFailure) return json({ error: { code: "boom", message: "boom" } }, 500)
      return json(searchResults.shift() ?? archiveResult([]))
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage(locale: "en" | "de" = "en") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter initialEntries={["/memory"]}>
          <Routes>
            <Route path="/memory" element={<MemoryPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function searchCalls(): string[] {
  return fetchMock.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.startsWith("/api/memory/search"))
}

describe("memory full-archive search (#102)", () => {
  it("searches the full archive with current filters, shows warnings and exits back", async () => {
    const user = userEvent.setup()
    const older = fact({
      id: "f-old-archive", text: "Archived old coffee fact", status: "superseded",
    })
    const newest = fact({ id: "f-new-archive", text: "New coffee fact", supersedes: ["f-old-archive"] })
    searchResults = [
      archiveResult([newest, older], { total: 250, truncated: true, scanTruncated: true }),
      archiveResult([], { total: 0 }),
    ]
    renderPage()
    await screen.findAllByTestId("memory-row")
    expect(screen.queryByText("f-old-archive")).not.toBeInTheDocument()

    await user.type(screen.getByTestId("memory-filter-search"), "coffee")
    await user.selectOptions(screen.getByTestId("memory-filter-status"), "superseded")
    holdSearch = true
    await user.click(screen.getByTestId("memory-search-full"))
    expect(screen.getByTestId("memory-search-status")).toHaveTextContent(
      "Searching the full archive…",
    )
    expect(screen.getByTestId("memory-search-full")).toHaveAttribute("aria-busy", "true")
    expect(screen.getByTestId("memory-search-full")).toBeEnabled()
    expect(screen.getByTestId("memory-search-exit")).toBeInTheDocument()
    expect(searchCalls()).toEqual([
      "/api/memory/search?search=coffee&status=superseded",
    ])
    releaseSearch?.()
    holdSearch = false

    const rows = await screen.findAllByTestId("memory-row")
    expect(rows).toHaveLength(2)
    expect(within(rows[0]!).getByText("f-new-archive")).toBeInTheDocument()
    expect(screen.getByTestId("memory-showing")).toHaveTextContent(
      "Showing 2 of 250 matching facts in the full archive.",
    )
    expect(screen.getByTestId("memory-search-truncated")).toHaveTextContent(
      "More matching facts exist than are shown",
    )
    expect(screen.getByTestId("memory-search-scan-truncated")).toHaveTextContent(
      "The archive file exceeds the scan limit",
    )
    await waitFor(() =>
      expect(screen.getByTestId("memory-search-full")).toHaveAttribute("aria-busy", "false"),
    )

    // Filter changes while active re-query the server, including empty matches.
    await user.selectOptions(screen.getByTestId("memory-filter-status"), "deleted")
    expect(await screen.findByTestId("memory-no-matches")).toHaveTextContent(
      "No facts in the full archive match these filters.",
    )
    expect(searchCalls()).toEqual([
      "/api/memory/search?search=coffee&status=superseded",
      "/api/memory/search?search=coffee&status=deleted",
    ])
    expect(screen.getByTestId("memory-showing")).toHaveTextContent(
      "Showing 0 of 0 matching facts in the full archive.",
    )

    await user.click(screen.getByTestId("memory-search-exit"))
    expect(screen.queryByTestId("memory-search-exit")).not.toBeInTheDocument()
    expect(screen.getByTestId("memory-no-matches")).toHaveTextContent(
      "No loaded facts match these filters.",
    )
    await user.click(screen.getByTestId("memory-filter-clear"))
    const restored = await screen.findAllByTestId("memory-row")
    expect(restored).toHaveLength(2)
    expect(screen.queryByText("f-old-archive")).not.toBeInTheDocument()
  })

  it("keeps the loaded list on failure and retries the full-archive search", async () => {
    const user = userEvent.setup()
    searchFailure = true
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-search-full"))
    await waitFor(() =>
      expect(screen.getByTestId("memory-search-status")).toHaveTextContent(
        "The full archive could not be searched.",
      ),
    )
    // Failure never wipes the loaded window rows.
    expect(screen.getAllByTestId("memory-row")).toHaveLength(2)
    expect(screen.getByText("f-loaded")).toBeInTheDocument()

    searchFailure = false
    searchResults = [archiveResult([fact({ id: "f-from-error", text: "Recovered archive fact" })])]
    await user.click(screen.getByTestId("memory-search-full"))
    const row = await screen.findByText("f-from-error")
    expect(row).toBeInTheDocument()
    expect(screen.getByTestId("memory-search-status")).toHaveTextContent("")
    expect(searchCalls()).toHaveLength(2)
  })

  it("renders German search controls and failure text", async () => {
    const user = userEvent.setup()
    searchFailure = true
    renderPage("de")
    await screen.findAllByTestId("memory-row")
    expect(screen.getByTestId("memory-search-full")).toHaveTextContent(
      "Gesamtes Archiv durchsuchen",
    )
    await user.click(screen.getByTestId("memory-search-full"))
    await waitFor(() =>
      expect(screen.getByTestId("memory-search-status")).toHaveTextContent(
        "Das gesamte Archiv konnte nicht durchsucht werden.",
      ),
    )
    expect(screen.getByTestId("memory-search-exit")).toHaveTextContent(
      "Zurück zu den geladenen Fakten",
    )
  })
})
