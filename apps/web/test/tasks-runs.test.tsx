import type { AutomationRun, Schedule, SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { TasksPage } from "../src/tasks/TasksPage"

const fetchMock = vi.fn()

const session: SessionInfo = {
  id: "ses_1", title: "Notes", directory: "/workspace", created: 1_000, updated: 1_000,
  pinned: false, archived: false, paused: false,
}

const schedule: Schedule = {
  id: "sch_1", sessionID: session.id, title: "Weekly summary", prompt: "Summarise the notes",
  status: "active", nextRunAt: Date.parse("2026-11-20T09:30:00Z"), runCount: 1,
  created: 1_000, updated: 1_000,
}

const runRow: AutomationRun = {
  id: "sch_1_run_1", automationId: "sch_1", run: 1, trigger: "manual", action: "prompt",
  startedAt: Date.parse("2026-11-16T09:30:00Z"), finishedAt: Date.parse("2026-11-16T09:30:00Z") + 95_000,
  durationMs: 95_000, outcome: "ok", output: "Done.", error: null, messageID: null,
}

let runRows: AutomationRun[]
let runsFailuresLeft: number

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  runRows = [runRow]
  runsFailuresLeft = 0
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/sessions" && method === "GET") return json([session])
    if (url === "/api/jobs" && method === "GET") return json([])
    const scheduleMatch = /^\/api\/sessions\/([^/]+)\/schedules$/.exec(url)
    if (scheduleMatch && method === "GET") return json([schedule])
    const runsMatch = /^\/api\/schedules\/[^/]+\/runs(?:\?.*)?$/.exec(url)
    if (runsMatch && method === "GET") {
      if (runsFailuresLeft > 0) {
        runsFailuresLeft -= 1
        return json({ error: { code: "unavailable", message: "boom" } }, 500)
      }
      return json(runRows)
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderPage() {
  const children: ReactNode = (
    <Routes>
      <Route path="/tasks" element={<TasksPage />} />
      <Route path="/c/:sessionId" element={<p>chat thread</p>} />
    </Routes>
  )
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={["/tasks"]}>{children}</MemoryRouter>
    </I18nProvider>,
  )
}

async function expandToError(user: ReturnType<typeof userEvent.setup>) {
  renderPage()
  const row = await screen.findByTestId("tasks-schedule")
  await user.click(within(row).getByTestId("tasks-runs-toggle"))
  await within(row).findByTestId("tasks-runs-error")
  return row
}

describe("schedule run history retry focus", () => {
  it("moves focus to the new Retry button when the retry fails again", async () => {
    const user = userEvent.setup()
    runsFailuresLeft = 2
    const row = await expandToError(user)

    await user.click(within(row).getByTestId("tasks-runs-retry"))

    await waitFor(() =>
      expect(within(row).getByTestId("tasks-runs-retry")).toHaveFocus(),
    )
  })

  it("moves focus to the runs panel when the retry succeeds", async () => {
    const user = userEvent.setup()
    runsFailuresLeft = 1
    const row = await expandToError(user)

    await user.click(within(row).getByTestId("tasks-runs-retry"))
    await within(row).findByTestId("tasks-runs-list")

    await waitFor(() =>
      expect(within(row).getByTestId("tasks-runs-panel")).toHaveFocus(),
    )
  })

  it("moves focus to the runs panel when the retry settles empty", async () => {
    const user = userEvent.setup()
    runsFailuresLeft = 1
    runRows = []
    const row = await expandToError(user)

    await user.click(within(row).getByTestId("tasks-runs-retry"))
    await within(row).findByTestId("tasks-runs-empty")

    await waitFor(() =>
      expect(within(row).getByTestId("tasks-runs-panel")).toHaveFocus(),
    )
  })

  it("does not steal focus on the first expand", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")
    const toggle = within(row).getByTestId("tasks-runs-toggle")

    await user.click(toggle)
    await within(row).findByTestId("tasks-runs-list")

    expect(toggle).toHaveFocus()
  })
})
