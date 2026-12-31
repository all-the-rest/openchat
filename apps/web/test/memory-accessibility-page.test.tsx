import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Fix-round pins for issue #74 (actor attribution after audit rotation,
 * chain-jump focus/announcements, settled count region, clear-filters,
 * delete/save focus flow, prune focus/announcement). Split out when the
 * sibling memory test files crossed the 400-line ratchet; the harness
 * mirrors `memory-archive-page.test.tsx` deliberately.
 */
interface MemorySource {
  sessionID?: string
  messageID?: string
  at?: string
}
interface Fact {
  id: string
  kind: string
  text: string
  topic: string
  trust: string
  status: string
  source?: MemorySource
  tags?: string[]
  supersedes?: string[]
  expiresAt?: string
  createdAt?: string
  lastConfirmedAt?: string
}
interface AuditEntry {
  action: string
  actor: string
  at: string
  reason: string
  ids: string[]
}
interface ResponseBody {
  facts: Fact[]
  audit: AuditEntry[]
  index: string
}

const fetchMock = vi.fn()
let fixture: ResponseBody
let prunePayload: { candidates: unknown[]; candidatesTotal: number; truncated: boolean }
let pruneFails = false
let failPatch = false
let failDelete = false

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function fact(overrides: Partial<Fact> & { id: string }): Fact {
  return {
    kind: "preference",
    text: "Plain text fact",
    topic: "general",
    trust: "explicit",
    status: "active",
    ...overrides,
  }
}

beforeEach(() => {
  fixture = {
    facts: [
      fact({ id: "f-1", text: "Prefers German UI", topic: "language" }),
      fact({ id: "f-2", kind: "decision", text: "Use plain files", topic: "storage" }),
    ],
    audit: [{ action: "write", actor: "agent", at: "t1", reason: "initial", ids: ["f-1"] }],
    index: "memory index",
  }
  prunePayload = {
    candidates: [{
      id: "f-2", kind: "decision", topic: "storage", text: "Use plain files",
      score: 2, createdAt: "2026-01-01", reason: "superseded",
    }],
    candidatesTotal: 1,
    truncated: false,
  }

  pruneFails = false
  failPatch = false
  failDelete = false
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"

    if (url === "/api/memory" && method === "GET") return json(fixture)
    if (url === "/api/memory/prune-preview" && method === "POST") {
      return pruneFails ? json({ error: { code: "boom", message: "boom" } }, 500) : json(prunePayload)
    }

    const match = /^\/api\/memory\/([^/]+)$/.exec(url)
    if (match && method === "PATCH" && failPatch) {
      return json({ error: { code: "boom", message: "boom" } }, 500)
    }
    if (match && method === "PATCH") {
      const id = decodeURIComponent(match[1] ?? "")
      const body = JSON.parse(String(init?.body ?? "{}")) as Partial<Fact>
      fixture = {
        ...fixture,
        facts: fixture.facts.map((entry) => (entry.id === id ? { ...entry, ...body } : entry)),
      }
      return json(fixture.facts.find((entry) => entry.id === id))
    }
    if (match && method === "DELETE") {
      return failDelete ? json({ error: { code: "boom", message: "boom" } }, 500) : json({ ok: true })
    }

    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/memory"]}>
          <Routes>
            <Route path="/memory" element={<MemoryPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("memory page fix round (#74)", () => {
  it("attributes only the new id of a changed update after the write entry rotated out", async () => {
    fixture = {
      facts: [
        fact({ id: "f-old", status: "superseded", text: "Prefers tea" }),
        fact({ id: "f-new", status: "active", text: "Prefers coffee", supersedes: ["f-old"] }),
      ],
      // The creating write entry is gone from the tail; only the update remains.
      audit: [
        { action: "update", actor: "owner", at: "t2", reason: "applied 1 update(s)", ids: ["f-old", "f-new"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
    expect(within(rows[1]!).getByTestId("memory-actor")).toHaveTextContent("Owner")
  })

  it("never attributes a confirm-only update to the fact", async () => {
    fixture = {
      facts: [fact({ id: "f-conf" })],
      audit: [
        { action: "update", actor: "owner", at: "t2", reason: "applied 1 update(s)", ids: ["f-conf"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
  })
  it("moves focus to the jumped-to row and announces it", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [
        fact({ id: "f-old", status: "superseded", text: "Prefers tea" }),
        fact({ id: "f-new", status: "active", text: "Prefers coffee", supersedes: ["f-old"] }),
      ],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const jumper = within(rows[0]!).getByRole("button", {
      name: "Superseded by fact f-new: Prefers coffee",
    })
    await user.click(jumper)

    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    const targetRow = document.querySelector('[data-fact-id="f-new"]')!
    await waitFor(() => expect(targetRow.contains(document.activeElement)).toBe(true))
    expect(screen.getByTestId("memory-jump-announcement")).toHaveTextContent(
      "Fact f-new is shown below: Prefers coffee",
    )
  })

  it("announces a jump target outside the loaded facts and focuses search", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [fact({ id: "f-new", text: "Prefers coffee", supersedes: ["f-gone"] })],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    await user.click(within(rows[0]!).getByTestId("memory-chain-link"))

    expect(await screen.findByTestId("memory-no-matches")).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByTestId("memory-jump-announcement")).toHaveTextContent(
        "That fact is not in the loaded facts.",
      ),
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("memory-filter-search")),
    )
  })

  it("settles the loaded-count announcement and clears filters with focus", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findAllByTestId("memory-row")
    await waitFor(() =>
      expect(screen.getByTestId("memory-showing")).toHaveTextContent("2 of 2 loaded facts"),
    )

    await user.type(screen.getByTestId("memory-filter-search"), "zzz")
    await waitFor(() => expect(screen.getByTestId("memory-no-matches")).toBeInTheDocument())
    await user.click(screen.getByTestId("memory-filter-clear"))

    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(2))
    expect(screen.getByTestId("memory-filter-search")).toHaveValue("")
    expect(document.activeElement).toBe(screen.getByTestId("memory-filter-search"))
  })

  it("names row actions with their fact and focuses the delete reason flow", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    expect(within(row).getByRole("button", { name: "Edit fact f-1" })).toBeInTheDocument()
    const toggle = within(row).getByRole("button", { name: "Delete fact f-1" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).not.toHaveAttribute("aria-controls")
    // Blank created/confirmed cells read as localized "Not recorded".
    expect(within(row).getByTestId("memory-created")).toHaveTextContent("Not recorded")
    expect(within(row).getByTestId("memory-confirmed")).toHaveTextContent("Not recorded")

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAttribute("aria-controls", "memory-delete-panel-f-1")
    await waitFor(() =>
      expect(document.activeElement).toBe(within(row).getByTestId("memory-delete-reason")),
    )
    expect(within(row).getByRole("button", { name: "Confirm deletion of fact f-1" })).toBeDisabled()
    expect(within(row).getByRole("button", { name: "Cancel deletion of fact f-1" })).toBeInTheDocument()

    await user.click(within(row).getByTestId("memory-delete-cancel"))
    await waitFor(() => expect(document.activeElement).toBe(toggle))
  })

  it("returns focus to the row Edit button after saving", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-edit"))
    expect(within(row).getByRole("button", { name: "Save fact f-1" })).toBeInTheDocument()
    expect(within(row).getByRole("button", { name: "Cancel editing fact f-1" })).toBeInTheDocument()
    await user.click(within(row).getByTestId("memory-save"))
    await waitFor(() =>
      expect(document.activeElement).toBe(within(screen.getAllByTestId("memory-row")[0]!).getByTestId("memory-edit")),
    )
  })

  it("restores focus after prune preview and announces candidates incl. truncation", async () => {
    const user = userEvent.setup()
    prunePayload = {
      candidates: [
        {
          id: "f-2", kind: "decision", topic: "storage", text: "Use plain files",
          score: 2, createdAt: "2026-01-01", reason: "superseded",
        },
        {
          id: "f-1", kind: "preference", topic: "language", text: "Prefers German UI",
          score: 1, createdAt: "2026-01-01",
        },
      ],
      candidatesTotal: 250,
      truncated: true,
    }
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-prune-preview"))

    const found = await screen.findAllByTestId("memory-prune-candidate")
    expect(found[0]).toBeInTheDocument()
    // A missing reason reads as the localized unknown label, not an empty cell.
    expect(found[1]).toHaveTextContent("Unknown")
    await waitFor(() =>
      expect(screen.getByTestId("memory-prune-status")).toHaveTextContent(
        "Prune preview finished: 250 candidates.",
      ),
    )
    expect(screen.getByTestId("memory-prune-showing")).toHaveTextContent(
      "Showing first 2 of 250 candidates.",
    )
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("memory-prune-preview")),
    )
  })
})
