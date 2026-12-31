import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryFindRow } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { MemoryPage } from "../src/pages/MemoryPage"
import {
  PRUNE_REMINDER_INTERVAL_MS, PRUNE_REMINDER_KEY,
} from "../src/pages/memory/MemoryPruneSection"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Follow-up #102: owner-confirmed prune apply + weekly dry-run reminder on the
 * `/memory` page. Tests confirmation, literal confirm body, busy/error/success
 * recovery, focus handling, reminder cadence and German labels.
 */
const fetchMock = vi.fn()
let applyFails: boolean
let holdApply: boolean
let releaseApply: (() => void) | null
let previewAfterApply: MemoryFindRow[]
let loadCount = 0

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  window.localStorage.clear()
  applyFails = false
  holdApply = false
  releaseApply = null
  loadCount = 0
  previewAfterApply = []
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/memory" && method === "GET") {
      loadCount += 1
      return json({
        facts: [
          {
            id: "f-active", kind: "preference", text: "Active fact", topic: "general",
            tags: [], source: {}, trust: "explicit", status: "active", supersedes: [],
            createdAt: "2026-01-01T00:00:00.000Z", lastConfirmedAt: "2026-01-01T00:00:00.000Z",
            checksum: "sum",
          },
        ],
        audit: [],
        index: "memory index",
      })
    }
    if (url === "/api/memory/prune-preview" && method === "POST") {
      return json({
        candidates: previewAfterApply.length > 0 ? previewAfterApply : [{
          id: "f-old", kind: "preference", topic: "drinks", text: "Old fact",
          score: 2, createdAt: "2026-01-01", reason: "superseded",
        }],
        candidatesTotal: 1,
        truncated: false,
      })
    }
    if (url === "/api/memory/prune" && method === "POST") {
      if (holdApply) await new Promise<void>((resolve) => { releaseApply = resolve })
      if (applyFails) return json({ error: { code: "boom", message: "boom" } }, 500)
      return json({ ok: true, removed: ["f-old"] })
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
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

function pruneCalls(): Array<{ url: string; body: unknown }> {
  return fetchMock.mock.calls
    .filter(([url]) => String(url) === "/api/memory/prune")
    .map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(String((init as RequestInit | undefined)?.body ?? "null")),
    }))
}

describe("memory prune apply and weekly reminder (#102)", () => {
  it("shows the weekly reminder until a preview runs and remains hidden within 7 days", async () => {
    const user = userEvent.setup()
    const first = renderPage()
    await screen.findAllByTestId("memory-row")
    expect(screen.getByTestId("memory-prune-reminder")).toHaveTextContent(
      "Weekly prune check",
    )
    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    expect(screen.queryByTestId("memory-prune-reminder")).not.toBeInTheDocument()
    const saved = Number(window.localStorage.getItem(PRUNE_REMINDER_KEY))
    expect(Number.isFinite(saved)).toBe(true)
    first.unmount()

    window.localStorage.setItem(PRUNE_REMINDER_KEY, String(Date.now() - 1000))
    const recent = renderPage()
    await screen.findAllByTestId("memory-row")
    expect(screen.queryByTestId("memory-prune-reminder")).not.toBeInTheDocument()
    recent.unmount()

    window.localStorage.setItem(
      PRUNE_REMINDER_KEY, String(Date.now() - PRUNE_REMINDER_INTERVAL_MS - 1000),
    )
    renderPage()
    await screen.findAllByTestId("memory-row")
    expect(screen.getByTestId("memory-prune-reminder")).toBeInTheDocument()
  })

  it("requires inline confirmation, posts confirm:true, applies once and restores focus", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    expect(screen.queryByTestId("memory-prune-apply-panel")).not.toBeInTheDocument()

    await user.click(screen.getByTestId("memory-prune-apply"))
    const panel = screen.getByTestId("memory-prune-apply-panel")
    expect(
      within(panel).getByText(/Applying removes every prune candidate \(1 fact\)/),
    ).toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByTestId("memory-prune-apply-confirm"))
    await user.click(screen.getByTestId("memory-prune-apply-cancel"))
    expect(screen.queryByTestId("memory-prune-apply-panel")).not.toBeInTheDocument()
    expect(document.activeElement).toBe(screen.getByTestId("memory-prune-apply"))
    expect(pruneCalls()).toEqual([])

    await user.click(screen.getByTestId("memory-prune-apply"))
    holdApply = true
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))
    expect(screen.getByTestId("memory-prune-apply-confirm")).toBeDisabled()
    expect(screen.getByTestId("memory-prune-apply-cancel")).toBeDisabled()
    expect(pruneCalls()).toEqual([
      { url: "/api/memory/prune", body: { confirm: true, superseded: true } },
    ])
    releaseApply?.()
    holdApply = false

    expect(await screen.findByTestId("memory-prune-result")).toHaveTextContent(
      "Prune applied: 1 fact removed.",
    )
    expect(screen.getByTestId("memory-prune-status")).toHaveTextContent(
      "Prune applied: 1 fact removed.",
    )
    expect(screen.queryByTestId("memory-prune-candidate")).not.toBeInTheDocument()
    expect(screen.queryByTestId("memory-prune-apply-panel")).not.toBeInTheDocument()
    await waitFor(() => expect(loadCount).toBeGreaterThanOrEqual(2))
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId("memory-prune-preview")),
    )
  })

  it("keeps candidates visible, reports failure and allows retry without faking success", async () => {
    const user = userEvent.setup()
    applyFails = true
    renderPage()
    await screen.findAllByTestId("memory-row")
    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    await user.click(screen.getByTestId("memory-prune-apply"))
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))

    await waitFor(() =>
      expect(screen.getByTestId("memory-prune-status")).toHaveTextContent(
        "The prune could not be applied.",
      ),
    )
    const panel = screen.getByTestId("memory-prune-apply-panel")
    expect(within(panel).getByText("The prune could not be applied.")).toBeInTheDocument()
    expect(within(panel).queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.getByTestId("memory-prune-candidate")).toBeInTheDocument()
    expect(screen.queryByTestId("memory-prune-result")).not.toBeInTheDocument()
    expect(screen.getByTestId("memory-prune-apply-confirm")).toBeEnabled()

    applyFails = false
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))
    expect(await screen.findByTestId("memory-prune-result")).toHaveTextContent(
      "Prune applied: 1 fact removed.",
    )
    expect(pruneCalls()).toHaveLength(2)
  })

  it("renders German apply and reminder labels", async () => {
    const user = userEvent.setup()
    renderPage("de")
    await screen.findAllByTestId("memory-row")
    expect(screen.getByTestId("memory-prune-reminder")).toHaveTextContent(
      "Wöchentliche Aufräum-Prüfung",
    )
    await user.click(screen.getByTestId("memory-prune-preview"))
    await screen.findByTestId("memory-prune-candidate")
    expect(screen.getByTestId("memory-prune-apply")).toHaveTextContent("Aufräumen anwenden…")
    await user.click(screen.getByTestId("memory-prune-apply"))
    expect(screen.getByTestId("memory-prune-apply-confirm")).toHaveTextContent(
      "Aufräumen bestätigen",
    )
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))
    expect(await screen.findByTestId("memory-prune-result")).toHaveTextContent(
      "Aufräumen angewendet: 1 Fakt entfernt.",
    )
  })

  it("warns that a truncated preview still applies every candidate", async () => {
    const user = userEvent.setup()
    previewAfterApply = Array.from({ length: 2 }, (_, index) => ({
      id: `f-bulk-${index}`, kind: "preference", topic: "bulk", text: `Fact ${index}`,
      score: 2, createdAt: "2026-01-01", reason: "superseded",
    }))
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String((input as Request).url)
      const method = init?.method ?? "GET"
      if (url === "/api/memory" && method === "GET") {
        return json({ facts: [], audit: [], index: "memory index" })
      }
      if (url === "/api/memory/prune-preview" && method === "POST") {
        return json({
          candidates: previewAfterApply,
          candidatesTotal: 250,
          truncated: true,
        })
      }
      if (url === "/api/memory/prune" && method === "POST") {
        return json({
          ok: true,
          removed: Array.from({ length: 250 }, (_, index) => `f-bulk-${index}`),
        })
      }
      throw new Error(`unexpected request: ${method} ${url}`)
    })
    renderPage()
    await screen.findByTestId("memory-prune")
    await user.click(screen.getByTestId("memory-prune-preview"))
    expect(await screen.findAllByTestId("memory-prune-candidate")).toHaveLength(2)
    expect(screen.getByTestId("memory-prune-showing")).toHaveTextContent(
      "Showing first 2 of 250 candidates.",
    )
    await user.click(screen.getByTestId("memory-prune-apply"))
    const panel = screen.getByTestId("memory-prune-apply-panel")
    expect(panel).toHaveTextContent(
      "Applying removes every prune candidate (250 facts), including any beyond the listed preview.",
    )
    await user.click(screen.getByTestId("memory-prune-apply-confirm"))
    expect(await screen.findByTestId("memory-prune-result")).toHaveTextContent(
      "Prune applied: 250 facts removed.",
    )
  })
})
