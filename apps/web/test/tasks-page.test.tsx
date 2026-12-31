import type { AutomationRun, BackgroundJob, Schedule, SessionInfo } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { TasksPage } from "../src/tasks/TasksPage"
import { jobs, schedule, seededRuns, session } from "./tasks-fixtures"

const fetchMock = vi.fn()

let sessions: SessionInfo[]
let schedules: Schedule[]
let jobRows: BackgroundJob[]
let failLoad: boolean
let failAction: boolean
let actionHold: Promise<void> | null
let runRows: AutomationRun[]
let runsHttpStatus: number
let runsFailuresLeft: number

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  sessions = []
  schedules = []
  jobRows = []
  failLoad = false
  failAction = false
  actionHold = null
  runRows = seededRuns
  runsHttpStatus = 200
  runsFailuresLeft = 0

  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (failLoad && method === "GET") return json({ error: { code: "unavailable" } }, 503)

    if (url === "/api/sessions" && method === "GET") return json(sessions)
    if (url === "/api/jobs" && method === "GET") return json(jobRows)
    if (url === "/api/permissions" && method === "GET") {
      return json({
        requests: [], handoffs: [], sessionsChecked: 0, sessionsFailed: 0,
        truncated: false, handoffsSupported: true,
      })
    }
    if (url === "/api/apps" && method === "GET") {
      return json({ available: true, servers: [], skills: [] })
    }
    const scheduleMatch = /^\/api\/sessions\/([^/]+)\/schedules$/.exec(url)
    if (scheduleMatch && method === "GET") {
      return json(schedules.filter((row) => row.sessionID === scheduleMatch[1]))
    }
    if (scheduleMatch && method === "POST") {
      if (failAction) return json({ error: { code: "invalid_request" } }, 400)
      const body = JSON.parse(String(init?.body)) as { prompt: string; ends: { after?: string } }
      const created: Schedule = {
        id: "sch_new",
        sessionID: scheduleMatch[1] ?? "",
        title: body.prompt,
        prompt: body.prompt,
        status: "active",
        runCount: 0,
        created: 5_000,
        updated: 5_000,
      }
      schedules = [...schedules, created]
      return json(created, 201)
    }
    const actionMatch = /^\/api\/schedules\/([^/]+)\/(pause|resume)$/.exec(url)
    if (actionMatch && method === "POST") {
      if (actionHold) await actionHold
      if (failAction) return json({ error: { code: "unavailable" } }, 400)
      schedules = schedules.map((row) =>
        row.id === actionMatch[1]
          ? { ...row, status: actionMatch[2] === "pause" ? "paused" : "active" }
          : row,
      )
      return json(schedules.find((row) => row.id === actionMatch[1]))
    }
    const runsMatch = /^\/api\/schedules\/[^/]+\/runs(?:\?.*)?$/.exec(url)
    if (runsMatch && method === "GET") {
      if (runsFailuresLeft > 0) {
        runsFailuresLeft -= 1
        return json({ error: { code: "unavailable", message: "boom" } }, 500)
      }
      if (runsHttpStatus !== 200) {
        return json({ error: { code: "unsupported", message: "no history" } }, runsHttpStatus)
      }
      return json(runRows)
    }
    const deleteMatch = /^\/api\/schedules\/([^/]+)$/.exec(url)
    if (deleteMatch && method === "DELETE") {
      schedules = schedules.filter((row) => row.id !== deleteMatch[1])
      return json({ ok: true })
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function providers(children: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={["/tasks"]}>{children}</MemoryRouter>
    </I18nProvider>,
  )
}

function renderPage() {
  return providers(
    <Routes>
      <Route path="/tasks" element={<TasksPage />} />
      <Route path="/c/:sessionId" element={<p>chat thread</p>} />
    </Routes>,
  )
}

describe("/tasks page", () => {
  it("renders the server note and both empty sections", async () => {
    renderPage()
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeVisible()
    expect(screen.getByRole("note")).toHaveTextContent(
      "Scheduled tasks run on the server even when the browser is closed.",
    )
    expect(screen.getByTestId("tasks-schedules-empty")).toBeVisible()
    expect(screen.getByTestId("tasks-jobs-empty")).toBeVisible()
    expect(screen.getByTestId("tasks-create-form")).toBeVisible()
    expect(screen.getByText("Create a chat before scheduling a task.")).toBeVisible()
  })

  it("renders schedules, session links and jobs with running first", async () => {
    sessions = [session]
    schedules = [schedule]
    jobRows = jobs
    renderPage()

    const row = await screen.findByTestId("tasks-schedule")
    expect(within(row).getByText("Weekly summary")).toBeVisible()
    expect(within(row).getByTestId("tasks-schedule-status")).toHaveTextContent("Active")
    expect(within(row).getByTestId("tasks-schedule-session")).toHaveAttribute("href", "/c/ses_1")
    expect(within(row).getByText(/Next run:/)).toBeVisible()
    expect(within(row).getByText(/Ends:/)).toBeVisible()

    // Activity groups: the running subagent leads its group, the completed
    // shell job sits in Done.
    const runningGroup = await screen.findByTestId("tasks-activity-group-running")
    const runningItems = within(runningGroup).getAllByTestId("tasks-job")
    expect(runningItems).toHaveLength(1)
    expect(runningGroup).toHaveTextContent("Subagent")
    expect(runningGroup).toHaveTextContent("Review the diff")
    const doneGroup = screen.getByTestId("tasks-activity-group-done")
    expect(within(doneGroup).getAllByTestId("tasks-job")).toHaveLength(1)
    expect(screen.getAllByTestId("tasks-job")).toHaveLength(2)
  })

  it("pauses, resumes and deletes only after confirmation", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [{ ...schedule }]
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")

    await user.click(within(row).getByTestId("tasks-pause"))
    await waitFor(() => expect(within(row).getByTestId("tasks-schedule-status")).toHaveTextContent("Paused"))
    // Pause<->resume swap restores focus to the swapped button in the row.
    await waitFor(() => expect(within(row).getByTestId("tasks-resume")).toHaveFocus())
    await user.click(within(row).getByTestId("tasks-resume"))
    await waitFor(() => expect(within(row).getByTestId("tasks-schedule-status")).toHaveTextContent("Active"))
    await waitFor(() => expect(within(row).getByTestId("tasks-pause")).toHaveFocus())

    await user.click(within(row).getByTestId("tasks-delete"))
    expect(within(row).getByTestId("tasks-delete-confirm")).toBeVisible()
    await user.click(within(row).getByTestId("tasks-delete-cancel"))
    expect(within(row).queryByTestId("tasks-delete-confirm")).toBeNull()

    await user.click(within(row).getByTestId("tasks-delete"))
    await user.click(within(row).getByTestId("tasks-delete-confirm"))
    await waitFor(() => expect(screen.queryByTestId("tasks-schedule")).toBeNull())
  })

  it("parks delete-confirm focus on Cancel (title-labelled) and settles on the next row", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [
      { ...schedule },
      { ...schedule, id: "sch_2", title: "Second schedule" },
    ]
    renderPage()
    const rows = await screen.findAllByTestId("tasks-schedule")
    const first = rows[0] as HTMLElement
    const second = rows[1] as HTMLElement

    await user.click(within(first).getByTestId("tasks-delete"))
    const cancel = within(first).getByTestId("tasks-delete-cancel")
    expect(
      within(first).getByRole("button", { name: "Cancel deletion of Weekly summary" }),
    ).toBe(cancel)
    await waitFor(() => expect(cancel).toHaveFocus())

    await user.click(cancel)
    await waitFor(() => expect(within(first).getByTestId("tasks-delete")).toHaveFocus())

    await user.click(within(first).getByTestId("tasks-delete"))
    await user.click(within(first).getByTestId("tasks-delete-confirm"))
    expect(await screen.findByTestId("tasks-create-notice")).toHaveTextContent(
      "Deleted: Weekly summary.",
    )
    expect(screen.queryAllByTestId("tasks-schedule")).toHaveLength(1)
    await waitFor(() => expect(within(second).getByTestId("tasks-delete")).toHaveFocus())
  })

  it("parks focus on the notice while a held pause is in flight, then restores Pause on failure", async () => {
    sessions = [session]
    schedules = [{ ...schedule }]
    failAction = true
    let release!: () => void
    actionHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")
    const pause = within(row).getByTestId("tasks-pause")

    // Synchronous dispatch: the pause is held in flight, so focus must sit
    // on the parked notice — never dropped to <body> by the disabled button.
    fireEvent.click(pause)
    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveFocus())
    expect(pause).toBeDisabled()

    release()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The action failed. The schedule did not change.",
    )
    await waitFor(() => expect(pause).toHaveFocus())
    expect(within(row).getByTestId("tasks-schedule-status")).toHaveTextContent("Active")
  })

  it("creates a schedule from the form", async () => {
    const user = userEvent.setup()
    sessions = [session]
    renderPage()
    await screen.findByTestId("tasks-create-form")
    await user.type(screen.getByTestId("tasks-create-prompt"), "Check the build")
    await user.click(screen.getByTestId("tasks-create-submit"))

    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent("Schedule created."))
    expect(await screen.findByTestId("tasks-schedule")).toHaveTextContent("Check the build")
    const createCall = fetchMock.mock.calls.find(
      (call: unknown[]) =>
        String(call[0]).includes("/schedules") &&
        (call[1] as RequestInit | undefined)?.method === "POST",
    ) as unknown[] | undefined
    const createInit = createCall?.[1] as RequestInit | undefined
    expect(JSON.parse(String(createInit?.body))).toEqual({
      prompt: "Check the build",
      ends: { after: "30 minutes" },
    })
  })

  it("shows a retryable load error and an action error", async () => {
    const user = userEvent.setup()
    failLoad = true
    renderPage()
    expect(await screen.findByRole("alert")).toHaveTextContent("Tasks could not be loaded.")
    expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
    failLoad = false
    sessions = [session]
    schedules = [{ ...schedule }]
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await screen.findByTestId("tasks-schedule")

    failAction = true
    await user.click(await screen.findByTestId("tasks-pause"))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The action failed. The schedule did not change.",
    )
  })
})

describe("schedule run history", () => {
  function runsFetchCount(): number {
    return fetchMock.mock.calls.filter((call: unknown[]) =>
      String(call[0]).includes("/runs"),
    ).length
  }

  it("expands lazily, renders runs newest-first once and caches them", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [{ ...schedule }]
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")

    const toggle = within(row).getByTestId("tasks-runs-toggle")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(runsFetchCount()).toBe(0)

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    const list = await within(row).findByTestId("tasks-runs-list")
    const items = within(list).getAllByTestId("tasks-run")
    expect(items).toHaveLength(3)

    const [newest, failed, oldest] = items
    if (!newest || !failed || !oldest) throw new Error("Expected three runs")
    expect(within(newest).getByTestId("tasks-run-outcome")).toHaveTextContent("Completed")
    expect(within(newest).getByTestId("tasks-run-started")).toHaveTextContent("Started:")
    expect(within(newest).getByTestId("tasks-run-duration")).toHaveTextContent("Duration:")
    expect(within(newest).getByTestId("tasks-run-output")).toHaveTextContent("Summary ready.")
    expect(within(newest).getByTestId("tasks-run-session")).toHaveAttribute(
      "href",
      "/c/ses_1/msg_sch_1_run_3",
    )
    // Every run link carries its own start date, never one shared name.
    const names = within(list).getAllByTestId("tasks-run-session").map((link) => link.getAttribute("aria-label"))
    expect(names).toHaveLength(2)
    expect(names[0]).toMatch(/^Open run result from /)
    expect(new Set(names).size).toBe(2)
    expect(within(failed).getByTestId("tasks-run-outcome")).toHaveTextContent("Failed")
    expect(within(failed).getByTestId("tasks-run-error-preview")).toHaveTextContent(
      "The host did not answer in time.",
    )
    // Unknown host outcomes render their raw value, never a guessed label.
    expect(within(oldest).getByTestId("tasks-run-outcome")).toHaveTextContent("mystery")

    // Collapsing and reopening serves the cache: still one network read.
    await user.click(toggle)
    expect(within(row).queryByTestId("tasks-runs-list")).toBeNull()
    await user.click(toggle)
    await within(row).findByTestId("tasks-runs-list")
    expect(runsFetchCount()).toBe(1)
  })

  it("shows the documented empty state for a host with no runs", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [{ ...schedule }]
    runRows = []
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")

    await user.click(within(row).getByTestId("tasks-runs-toggle"))
    expect(await within(row).findByTestId("tasks-runs-empty")).toHaveTextContent("No runs yet.")
    expect(within(row).getByTestId("tasks-runs-empty")).toHaveAttribute("role", "status")
  })

  it("distinguishes an unsupported host (501) from an empty history", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [{ ...schedule }]
    runsHttpStatus = 501
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")

    await user.click(within(row).getByTestId("tasks-runs-toggle"))
    expect(await within(row).findByTestId("tasks-runs-unsupported")).toHaveTextContent(
      "This host does not keep run history.",
    )
    expect(within(row).getByTestId("tasks-runs-unsupported")).toHaveAttribute("role", "status")
    expect(within(row).queryByTestId("tasks-runs-empty")).toBeNull()
  })

  it("shows a retryable error when the runs read fails", async () => {
    const user = userEvent.setup()
    sessions = [session]
    schedules = [{ ...schedule }]
    runsFailuresLeft = 1
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")

    await user.click(within(row).getByTestId("tasks-runs-toggle"))
    expect(await within(row).findByTestId("tasks-runs-error")).toHaveTextContent(
      "Run history could not be loaded.",
    )
    // Synchronous dispatch: the reload is still in flight, so focus must sit
    // on the loading status instead of having dropped to <body>.
    fireEvent.click(within(row).getByTestId("tasks-runs-retry"))
    expect(within(row).getByTestId("tasks-runs-loading")).toHaveFocus()
    expect(await within(row).findByTestId("tasks-runs-list")).toBeVisible()
  })
})
