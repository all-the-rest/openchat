import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Archive-view tests for issue #74, split out of `memory-page.test.tsx` when
 * that file crossed the 400-line ratchet. The harness mirrors it deliberately
 * (fetch-level mock of the memory routes, plus the prune-preview POST).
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
      fact({
        id: "f-1",
        text: "**Prefers** <b>UI</b> in German",
        topic: "language",
        source: { sessionID: "s-1", messageID: "m-1", at: "t0" },
        createdAt: "2026-01-01",
        lastConfirmedAt: "2026-02-01",
      }),
      fact({
        id: "f-2",
        kind: "decision",
        text: "Use plain files",
        topic: "storage",
        trust: "inferred",
        status: "superseded",
      }),
    ],
    audit: [{ action: "write", actor: "agent", at: "t1", reason: "initial", ids: ["f-1"] }],
    index: "memory index",
  }

  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"

    if (url === "/api/memory" && method === "GET") {
      return json(fixture)
    }

    if (url === "/api/memory/prune-preview" && method === "POST") {
      return json({
        candidates: [{
          id: "f-2", kind: "decision", topic: "storage", text: "Use plain files",
          score: 2, createdAt: "2026-01-01", reason: "superseded",
        }],
      })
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

describe("memory archive page (#74)", () => {
  it("renders the three distinction cards without classifying facts by guessing", async () => {
    renderPage()
    const shared = await screen.findByTestId("memory-shared-card")
    expect(within(shared).getByText("Shared memory")).toBeInTheDocument()
    expect(shared).toHaveTextContent("Changing a setting does not rewrite facts")
    expect(shared).toHaveTextContent("A missing marker does not mean a fact was never shared")
    const ownNotes = screen.getByTestId("memory-own-notes-card")
    expect(within(ownNotes).getByText("Agent's own notes")).toBeInTheDocument()
    expect(ownNotes).toHaveTextContent("not injected into the chat memory index")
    expect(ownNotes).toHaveTextContent("deleting the agent or all data")
    expect(ownNotes).toHaveTextContent("delete-agent path is not available yet")
    // The card stays explanatory; own rows get a separate section (#101).
    expect(within(ownNotes).queryByTestId("memory-row")).toBeNull()
    const context = screen.getByTestId("memory-context-card")
    expect(within(context).getByText("Conversation context")).toBeInTheDocument()
    expect(context).toHaveTextContent("not stored memory")
    expect(within(context).getByTestId("memory-context-search")).toHaveAttribute(
      "href", "/search?scope=all",
    )
  })

  it("warns that deleting all data erases memory and links the data settings", async () => {
    renderPage()
    const notice = await screen.findByTestId("memory-data-notice")
    expect(notice).toHaveTextContent("also erases memory")
    expect(notice).toHaveTextContent("whole deployment, not just this account")
    expect(within(notice).getByTestId("memory-data-settings-link")).toHaveAttribute(
      "href", "/settings/data",
    )
  })

  it("renders the delete-all warning in German", async () => {
    renderPage("de")
    const notice = await screen.findByTestId("memory-data-notice")
    expect(notice).toHaveTextContent("Das Löschen aller Daten unter Einstellungen → Daten")
    expect(within(notice).getByTestId("memory-data-settings-link")).toHaveTextContent(
      "Dateneinstellungen öffnen",
    )
  })

  it("shows the recorded actor per fact, raw unknown actors bounded", async () => {
    const longActor = `curator-${"x".repeat(60)}`
    fixture = {
      facts: [
        fact({ id: "f-agent" }),
        fact({ id: "f-curator" }),
        fact({ id: "f-unknown" }),
      ],
      audit: [
        { action: "write", actor: "agent", at: "t1", reason: "wrote", ids: ["f-agent"] },
        { action: "write", actor: longActor, at: "t2", reason: "wrote", ids: ["f-curator"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-actor")).toHaveTextContent("Agent")
    const rawActor = within(rows[1]!).getByTestId("memory-actor")
    expect(rawActor.textContent).toContain("curator-")
    expect(rawActor.textContent).not.toContain(longActor)
    expect(rawActor.textContent!.length).toBeLessThanOrEqual(48)
    expect(within(rows[2]!).getByTestId("memory-actor")).toHaveTextContent("Not recorded")
  })

  it("filters the archive by status, kind and derived expiry", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [
        fact({ id: "f-active" }),
        fact({ id: "f-superseded", kind: "decision", status: "superseded" }),
        fact({ id: "f-expired", status: "active", expiresAt: "2020-01-01T00:00:00.000Z" }),
      ],
      audit: [],
      index: "memory index",
    }
    renderPage()
    expect(await screen.findAllByTestId("memory-row")).toHaveLength(3)

    await user.selectOptions(screen.getByTestId("memory-filter-status"), "superseded")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(within(screen.getAllByTestId("memory-row")[0]!).getByText("f-superseded")).toBeInTheDocument()

    await user.selectOptions(screen.getByTestId("memory-filter-status"), "expired")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    const expiredRow = screen.getAllByTestId("memory-row")[0]!
    expect(within(expiredRow).getByText("f-expired")).toBeInTheDocument()
    expect(within(expiredRow).getByText("Expired")).toBeInTheDocument()

    await user.selectOptions(screen.getByTestId("memory-filter-status"), "")
    await user.selectOptions(screen.getByTestId("memory-filter-kind"), "decision")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(within(screen.getAllByTestId("memory-row")[0]!).getByText("f-superseded")).toBeInTheDocument()
  })

  it("searches text and tags, and shows tags and expiry per row", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [
        fact({
          id: "f-tagged", text: "Prefers German UI", topic: "language",
          tags: ["<b>locale</b>", "ui"], expiresAt: "2027-01-01T00:00:00.000Z",
        }),
        fact({ id: "f-other", text: "Likes tea", topic: "drinks" }),
      ],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    expect(within(rows[0]!).getByTestId("memory-tags")).toHaveTextContent("<b>locale</b>, ui")
    expect(within(rows[0]!).getByTestId("memory-expires")).toHaveTextContent("2027-01-01")
    expect(within(rows[1]!).getByTestId("memory-expires")).toHaveTextContent("Never")
    // Markup in a tag stays text: React never builds the element.
    expect(document.querySelector("b")).toBeNull()

    await user.type(screen.getByTestId("memory-filter-topic"), "locale")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))

    await user.clear(screen.getByTestId("memory-filter-topic"))
    await user.type(screen.getByTestId("memory-filter-search"), "german")
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(within(screen.getAllByTestId("memory-row")[0]!).getByText("f-tagged")).toBeInTheDocument()
  })

  it("links the supersession chain in both directions", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [
        fact({ id: "f-old", status: "superseded", text: "Prefers tea" }),
        fact({ id: "f-new", status: "active", text: "Prefers coffee", supersedes: ["f-old"] }),
      ],
      audit: [
        { action: "write", actor: "agent", at: "t1", reason: "wrote", ids: ["f-old"] },
        { action: "update", actor: "owner", at: "t2", reason: "applied 1 update(s)", ids: ["f-old", "f-new"] },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const oldRow = rows[0]!
    const newRow = rows[1]!
    expect(within(oldRow).getByTestId("memory-chain")).toHaveTextContent("Superseded by:")
    expect(within(oldRow).getByTestId("memory-chain-link")).toHaveAttribute("data-chain-target", "f-new")
    expect(within(newRow).getByTestId("memory-chain")).toHaveTextContent("Supersedes:")
    expect(within(newRow).getByTestId("memory-chain-link")).toHaveAttribute("data-chain-target", "f-old")
    expect(within(newRow).getByTestId("memory-actor")).toHaveTextContent("Owner")

    await user.click(within(oldRow).getByTestId("memory-chain-link"))
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(within(screen.getAllByTestId("memory-row")[0]!).getByText("f-new")).toBeInTheDocument()

    await user.click(within(screen.getAllByTestId("memory-row")[0]!).getByTestId("memory-chain-link"))
    await waitFor(() => expect(screen.getAllByTestId("memory-row")).toHaveLength(1))
    expect(within(screen.getAllByTestId("memory-row")[0]!).getByText("f-old")).toBeInTheDocument()
  })

  it("previews prune candidates with reasons without changing the list", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-prune-preview"))

    const candidate = await screen.findByTestId("memory-prune-candidate")
    expect(candidate).toHaveTextContent("f-2")
    expect(candidate).toHaveTextContent("Superseded")
    const call = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === "/api/memory/prune-preview"
        && (init as RequestInit | undefined)?.method === "POST",
    )
    expect(call).toBeDefined()
    expect(JSON.parse(String((call?.[1] as RequestInit).body))).toEqual({ superseded: true })
    // Preview only: both facts are still listed.
    expect(screen.getAllByTestId("memory-row")).toHaveLength(2)
  })
})
