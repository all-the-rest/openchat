import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryArchiveResult, MemoryFact } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * First wave of #101: scope badges, the All/Own/Shared filter (loaded window
 * and full-archive query), and the own-notes section on `/memory`.
 */
const fetchMock = vi.fn()
let fixture: { facts: MemoryFact[]; audit: unknown[]; index: string }
let searchResults: MemoryArchiveResult[]

function fact(overrides: Partial<MemoryFact> & { id: string }): MemoryFact {
  return {
    kind: "preference", text: "Plain fact", topic: "general", tags: [], source: {},
    trust: "explicit", status: "active", supersedes: [],
    createdAt: "2026-01-01T00:00:00.000Z", lastConfirmedAt: "2026-01-01T00:00:00.000Z",
    checksum: "sum", ...overrides,
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json" },
  })
}

function archiveResult(facts: MemoryFact[]): MemoryArchiveResult {
  return {
    facts, total: facts.length, offset: 0, limit: 100,
    truncated: false, scanTruncated: false,
  }
}

beforeEach(() => {
  fixture = {
    facts: [
      fact({ id: "f-own", text: "Agent's private note", scope: "own" }),
      fact({ id: "f-shared", text: "Owner fact", scope: "shared" }),
      fact({ id: "f-legacy", text: "Legacy fact" }),
    ],
    audit: [], index: "memory index",
  }
  searchResults = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/memory" && method === "GET") return json(fixture)
    if (url.startsWith("/api/memory/search") && method === "GET") {
      return json(searchResults.shift() ?? archiveResult([]))
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => { vi.unstubAllGlobals() })

function renderPage(locale: "en" | "de" = "en") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter initialEntries={["/memory"]}>
          <Routes><Route path="/memory" element={<MemoryPage />} /></Routes>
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

describe("memory scope on /memory (#101)", () => {
  it("shows a badge only when scope is present; unknown rows show none", async () => {
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const badgeFor = (id: string) => within(
      rows.find((row) => row.getAttribute("data-fact-id") === id)!,
    ).queryByTestId("memory-scope")
    expect(badgeFor("f-own")).toHaveTextContent("Own note")
    expect(badgeFor("f-shared")).toHaveTextContent("Shared")
    expect(badgeFor("f-legacy")).toBeNull()
  })

  it("renders German scope labels and filter label", async () => {
    renderPage("de")
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-scope")).toHaveTextContent("Eigene Notiz")
    expect(within(rows[1]!).getByTestId("memory-scope")).toHaveTextContent("Gemeinsam")
    expect(screen.getByLabelText("Bereich")).toBe(screen.getByTestId("memory-filter-scope"))
  })

  it("filters the loaded rows by All/Own/Shared", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findAllByTestId("memory-row")
    const archive = () => within(screen.getByTestId("memory-archive-region"))
    await user.selectOptions(screen.getByTestId("memory-filter-scope"), "own")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(archive().getByText("f-own")).toBeInTheDocument()
    await user.selectOptions(screen.getByTestId("memory-filter-scope"), "shared")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(archive().getByText("f-shared")).toBeInTheDocument()
    await user.selectOptions(screen.getByTestId("memory-filter-scope"), "")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(3))
  })

  it("passes the scope filter into the full-archive search query", async () => {
    const user = userEvent.setup()
    searchResults = [archiveResult([fact({ id: "f-own", scope: "own" })])]
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.selectOptions(screen.getByTestId("memory-filter-scope"), "own")
    await user.click(screen.getByTestId("memory-search-full"))
    await waitFor(() => expect(
      within(screen.getByTestId("memory-archive-region")).getByText("f-own"),
    ).toBeInTheDocument())
    expect(searchCalls()).toEqual(["/api/memory/search?scope=own"])
  })

  it("lists own rows in a separate section and hides it when there are none", async () => {
    renderPage()
    const section = await screen.findByTestId("memory-own-notes")
    expect(within(section).getByText("f-own")).toBeInTheDocument()
    expect(within(section).queryByText("f-shared")).toBeNull()
    expect(within(section).queryByText("f-legacy")).toBeNull()
  })

  it("uses effective status in the own-notes section", async () => {
    fixture = {
      facts: [fact({
        id: "f-own-expired", scope: "own", status: "active",
        expiresAt: "2020-01-01T00:00:00.000Z",
      })],
      audit: [], index: "memory index",
    }
    renderPage()
    const section = await screen.findByTestId("memory-own-notes")
    expect(within(section).getByText("Expired")).toBeInTheDocument()
  })

  it("does not render the own-notes section without own rows", async () => {
    fixture = {
      facts: [fact({ id: "f-shared", scope: "shared" }), fact({ id: "f-legacy" })],
      audit: [], index: "memory index",
    }
    renderPage()
    await screen.findAllByTestId("memory-row")
    expect(screen.queryByTestId("memory-own-notes")).toBeNull()
  })
})
