import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Follow-up #100: chain reasons and fact-level actor precedence on `/memory`.
 * Harness mirrors the sibling memory page tests deliberately.
 */
interface Fact {
  id: string
  kind: string
  text: string
  topic: string
  trust: string
  status: string
  tags?: string[]
  supersedes?: string[]
  actor?: string
  reason?: string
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

let fixture: ResponseBody
let patchBodies: unknown[] = []
const fetchMock = vi.fn()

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
  patchBodies = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/memory" && method === "GET") return json(fixture)
    const match = /^\/api\/memory\/([^/]+)$/.exec(url)
    if (match && method === "PATCH") {
      const id = decodeURIComponent(match[1] ?? "")
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      patchBodies.push(body)
      const updated = { ...fixture.facts.find((entry) => entry.id === id), ...body } as Fact
      fixture = { ...fixture, facts: fixture.facts.map((entry) => (entry.id === id ? updated : entry)) }
      return json(updated)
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

describe("memory chain reasons and fact-level actor (#100)", () => {
  it("shows the supersession reason as plain text and falls back when absent", async () => {
    fixture = {
      facts: [
        fact({ id: "f-old", status: "superseded", text: "Prefers tea" }),
        fact({
          id: "f-new", text: "Prefers coffee", supersedes: ["f-old"],
          reason: "<b>User</b> corrected the preference", actor: "owner",
        }),
        fact({ id: "f-old2", status: "superseded", text: "Use tabs" }),
        fact({ id: "f-new2", text: "Use spaces", supersedes: ["f-old2"], actor: "agent" }),
      ],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const oldRow = rows.find((row) => row.getAttribute("data-fact-id") === "f-old")!
    const newRow = rows.find((row) => row.getAttribute("data-fact-id") === "f-new")!
    const new2Row = rows.find((row) => row.getAttribute("data-fact-id") === "f-new2")!
    expect(within(oldRow).queryByTestId("memory-chain-reason")).toBeNull()
    expect(within(newRow).getByTestId("memory-chain-reason")).toHaveTextContent(
      "Reason: <b>User</b> corrected the preference",
    )
    expect(document.querySelector("b")).toBeNull()
    expect(within(new2Row).getByTestId("memory-chain-reason")).toHaveTextContent(
      "Reason: Not recorded",
    )
  })

  it("prefers fact-level actor over the audit tail and keeps the legacy exact-pair fallback", async () => {
    const longActor = `curator-${"x".repeat(60)}`
    fixture = {
      facts: [
        fact({ id: "f-fact", actor: "agent" }),
        fact({ id: "f-rotated", actor: "agent" }),
        fact({ id: "f-legacy-old", status: "superseded" }),
        fact({ id: "f-legacy-new", supersedes: ["f-legacy-old"] }),
        fact({ id: "f-raw", actor: longActor }),
      ],
      audit: [
        // A conflicting audit entry must not override the fact-level actor.
        { action: "write", actor: "owner", at: "t1", reason: "wrote", ids: ["f-fact"] },
        // Legacy rows without actor still use the exact changed-pair rule.
        {
          action: "update", actor: "owner", at: "t2", reason: "applied 1 update(s)",
          ids: ["f-legacy-old", "f-legacy-new"],
        },
      ],
      index: "memory index",
    }
    renderPage()
    const rows = await screen.findAllByTestId("memory-row")
    const actorFor = (id: string) => within(
      rows.find((row) => row.getAttribute("data-fact-id") === id)!,
    ).getByTestId("memory-actor")
    expect(actorFor("f-fact")).toHaveTextContent("Agent")
    expect(actorFor("f-rotated")).toHaveTextContent("Agent")
    expect(actorFor("f-legacy-old")).toHaveTextContent("Not recorded")
    expect(actorFor("f-legacy-new")).toHaveTextContent("Owner")
    expect(actorFor("f-raw").textContent).toContain("curator-")
    expect(actorFor("f-raw").textContent).not.toContain(longActor)
    expect(actorFor("f-raw").textContent!.length).toBeLessThanOrEqual(48)
  })

  it("lets the owner type an optional change reason in the edit form", async () => {
    const user = userEvent.setup()
    fixture = {
      facts: [fact({ id: "f-1", text: "Prefers tea", actor: "agent" })],
      audit: [],
      index: "memory index",
    }
    renderPage()
    const row = (await screen.findAllByTestId("memory-row"))[0]!
    await user.click(within(row).getByTestId("memory-edit"))
    const reasonInput = within(row).getByLabelText("Reason for change")
    expect(reasonInput).toBeInTheDocument()
    await user.type(reasonInput, "Owner clarified")
    await user.click(within(row).getByTestId("memory-save"))
    await waitFor(() => expect(patchBodies).toHaveLength(1))
    expect(patchBodies[0]).toEqual({
      text: "Prefers tea",
      topic: "general",
      reason: "Owner clarified",
    })
  })

  it("renders the German chain labels and fallback", async () => {
    fixture = {
      facts: [
        fact({ id: "f-old", status: "superseded", text: "Tee" }),
        fact({
          id: "f-new", text: "Kaffee", supersedes: ["f-old"],
          reason: "Geschmack geändert", actor: "owner",
        }),
        fact({ id: "f-old2", status: "superseded", text: "Tabs" }),
        fact({ id: "f-new2", text: "Leerzeichen", supersedes: ["f-old2"], actor: "agent" }),
      ],
      audit: [],
      index: "memory index",
    }
    renderPage("de")
    const rows = await screen.findAllByTestId("memory-row")
    const newRow = rows.find((row) => row.getAttribute("data-fact-id") === "f-new")!
    const new2Row = rows.find((row) => row.getAttribute("data-fact-id") === "f-new2")!
    expect(within(newRow).getByTestId("memory-chain-reason")).toHaveTextContent(
      "Grund: Geschmack geändert",
    )
    expect(within(new2Row).getByTestId("memory-chain-reason")).toHaveTextContent(
      "Grund: Nicht erfasst",
    )
  })
})
