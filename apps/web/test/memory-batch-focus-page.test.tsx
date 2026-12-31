import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Mini-fix-round pins for issue #74 (batch attribution probes, settled
 * count on narrowing, prune error surface, delete/save focus flows),
 * split out of `memory-accessibility-page.test.tsx` for the 400-line
 * ratchet. Earlier fix-round pins (actor attribution after audit rotation,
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
let holdPatch = false
let resolveHeldPatch: (() => void) | null = null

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
  holdPatch = false
  resolveHeldPatch = null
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
      if (!holdPatch) return json({ error: { code: "boom", message: "boom" } }, 500)
      return new Promise<Response>((resolve) => {
        resolveHeldPatch = () => resolve(json({ error: { code: "boom", message: "boom" } }, 500))
      })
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

describe("memory page mini fix round (#74)", () => {
  it("does not attribute legacy aggregated batch entries mixing confirms and pairs", async () => {
    fixture = {
      facts: [
        fact({ id: "f-x", text: "Confirmed later", supersedes: ["f-y"] }),
        fact({ id: "f-y", status: "superseded", text: "Superseded earlier" }),
        fact({ id: "f1", status: "superseded", text: "Old wording" }),
        fact({ id: "f2", text: "New wording", supersedes: ["f1"] }),
      ],
      // Aggregated batches as logged before the store split its entries:
      // [f-x, f-y] are both confirm-only (f-x merely superseded f-y in an
      // earlier edit); [f-x, f1, f2] mixes a confirm with a changed pair.
      audit: [
        { action: "update", actor: "owner", at: "t2", reason: "applied 2 update(s)", ids: ["f-x", "f-y"] },
        { action: "update", actor: "owner", at: "t3", reason: "applied 3 update(s)", ids: ["f-x", "f1", "f2"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    for (const row of rows) {
      expect(within(row).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
    }
  })

  it("attributes a split changed pair while a split confirm stays unattributed", async () => {
    fixture = {
      facts: [
        fact({ id: "f-x", text: "Confirmed later" }),
        fact({ id: "f1", status: "superseded", text: "Old wording" }),
        fact({ id: "f2", text: "New wording", supersedes: ["f1"] }),
      ],
      // The store's current shape: one entry per applied update.
      audit: [
        { action: "update", actor: "owner", at: "t2", reason: "applied 1 update(s)", ids: ["f-x"] },
        { action: "update", actor: "owner", at: "t3", reason: "applied 1 update(s)", ids: ["f1", "f2"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
    expect(within(rows[1]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
    expect(within(rows[2]!).getByTestId("memory-actor")).toHaveTextContent("Owner")
  })

  it("keeps the count region silent until the initial settle, then settles narrowing counts too", async () => {
    renderPage()
    await screen.findAllByTestId("memory-row")
    // Initial-load baseline guard: nothing announced before the first settle.
    expect(screen.getByTestId("memory-showing")).toHaveTextContent("")
    await waitFor(() =>
      expect(screen.getByTestId("memory-showing")).toHaveTextContent("2 of 2 loaded facts"),
    )

    // Narrowing: the settled count must not drop immediately per keystroke.
    fireEvent.change(screen.getByTestId("memory-filter-search"), { target: { value: "German" } })
    expect(screen.getAllByTestId("memory-row")).toHaveLength(1)
    expect(screen.getByTestId("memory-showing")).toHaveTextContent("2 of 2 loaded facts")
    await waitFor(() =>
      expect(screen.getByTestId("memory-showing")).toHaveTextContent("1 of 2 loaded facts"),
    )

    // An unchanged count stays put (no re-announcement surface change).
    fireEvent.change(screen.getByTestId("memory-filter-search"), { target: { value: "Germ" } })
    await new Promise((resolve) => setTimeout(resolve, 650))
    expect(screen.getByTestId("memory-showing")).toHaveTextContent("1 of 2 loaded facts")
  })

  it("announces a prune failure on one surface only", async () => {
    const user = userEvent.setup()
    pruneFails = true
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-prune-preview"))

    await waitFor(() =>
      expect(screen.getByTestId("memory-prune-status")).toHaveTextContent(
        "Prune candidates could not be loaded.",
      ),
    )
    const pruneSection = screen.getByTestId("memory-prune")
    expect(within(pruneSection).queryByRole("alert")).not.toBeInTheDocument()
    // Two text nodes (sr-only live region + visible plain text), one live surface.
    expect(within(pruneSection).getAllByText("Prune candidates could not be loaded."))
      .toHaveLength(2)
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("memory-prune-preview")),
    )
  })

  it("closes the delete panel on success and focuses the next row Edit", async () => {
    const user = userEvent.setup()
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    await user.click(within(rows[0]!).getByTestId("memory-delete-toggle"))
    await user.type(within(rows[0]!).getByTestId("memory-delete-reason"), "gone")
    await user.click(within(rows[0]!).getByRole("button", { name: "Confirm deletion of fact f-1" }))

    await waitFor(() =>
      expect(within(screen.getAllByTestId("memory-row")[0]!).queryByTestId("memory-delete-reason"))
        .not.toBeInTheDocument(),
    )
    const nextRow = screen.getAllByTestId("memory-row")[1]!
    await waitFor(() =>
      expect(document.activeElement).toBe(within(nextRow).getByTestId("memory-edit")),
    )
    expect(within(rows[0]!).getByRole("button", { name: "Delete fact f-1" }))
      .not.toHaveAttribute("aria-controls")
  })

  it("focuses the Archive heading after deleting the only row", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [fact({ id: "f-1", text: "Prefers German UI", topic: "language" })],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-delete-toggle"))
    await user.type(within(row).getByTestId("memory-delete-reason"), "gone")
    await user.click(within(row).getByRole("button", { name: "Confirm deletion of fact f-1" }))

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("memory-archive-heading")),
    )
  })

  it("restores focus to Save after a failed save", async () => {
    const user = userEvent.setup()
    failPatch = true
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-edit"))
    await user.click(within(row).getByTestId("memory-save"))

    expect(await within(row).findByRole("alert")).toHaveTextContent("could not be saved")
    await waitFor(() =>
      expect(document.activeElement).toBe(within(row).getByTestId("memory-save")),
    )
  })

  it("restores focus to Confirm after a failed delete", async () => {
    const user = userEvent.setup()
    failDelete = true
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-delete-toggle"))
    await user.type(within(row).getByTestId("memory-delete-reason"), "gone")
    await user.click(within(row).getByRole("button", { name: "Confirm deletion of fact f-1" }))

    expect(await within(row).findByRole("alert")).toHaveTextContent("could not be deleted")
    await waitFor(() =>
      expect(document.activeElement).toBe(within(row).getByTestId("memory-delete")),
    )
  })

  it("never attributes a legacy reverse-order aggregated pair", async () => {
    fixture = {
      facts: [
        fact({ id: "f-y", status: "superseded", text: "Superseded earlier" }),
        fact({ id: "f-x", text: "Confirmed later", supersedes: ["f-y"] }),
      ],
      // Legacy aggregated shape in reverse order with the batch reason:
      // the reason gate must refuse attribution in either direction.
      audit: [
        { action: "update", actor: "owner", at: "t2", reason: "applied 2 update(s)", ids: ["f-y", "f-x"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
    expect(within(rows[1]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
  })

  it("focuses the previous row Edit after deleting the last row", async () => {
    const user = userEvent.setup()
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const last = rows[1]!
    await user.click(within(last).getByTestId("memory-delete-toggle"))
    await user.type(within(last).getByTestId("memory-delete-reason"), "gone")
    await user.click(within(last).getByRole("button", { name: "Confirm deletion of fact f-2" }))

    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(screen.getAllByTestId("memory-row")[0]!).getByTestId("memory-edit"),
      ),
    )
  })

  it("does not steal focus on save failure when focus moved during flight", async () => {
    const user = userEvent.setup()
    failPatch = true
    holdPatch = true
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-edit"))
    await user.click(within(row).getByTestId("memory-save"))
    // The PATCH is still in flight (held by the mock); move focus outside.
    const topicFilter = screen.getByTestId("memory-filter-topic")
    await user.click(topicFilter)
    expect(document.activeElement).toBe(topicFilter)

    await act(async () => {
      resolveHeldPatch?.()
    })
    expect(await within(row).findByRole("alert")).toHaveTextContent("could not be saved")
    // Displaced-only restore must not steal focus back from the topic filter.
    expect(document.activeElement).toBe(topicFilter)
  })
})
