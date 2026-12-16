import type {
  BackgroundJob,
  PermissionRequest,
  Schedule,
  SessionInfo,
} from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { groupActivityJobs, taskSteerSessionID } from "../src/tasks/activity"
import { TasksPage } from "../src/tasks/TasksPage"

const fetchMock = vi.fn()

export const parent: SessionInfo = {
  id: "ses_parent",
  title: "Parent chat",
  directory: "/workspace",
  created: 1_000,
  updated: 1_000,
  pinned: false,
  archived: false,
  paused: false,
}

export const child: SessionInfo = {
  ...parent,
  id: "ses_child",
  title: "Child task",
  parentID: "ses_parent",
}

export const schedule: Schedule = {
  id: "sch_1",
  sessionID: "ses_parent",
  title: "Hourly check",
  prompt: "Check the build",
  status: "active",
  runCount: 0,
  created: 1_000,
  updated: 1_000,
}

export const waitingRequest: PermissionRequest = {
  id: "perm_1",
  sessionID: "ses_child",
  tool: "shell",
  action: "Run tests",
  resources: [],
}

export const activityState = {
  sessions: [] as SessionInfo[],
  schedules: [] as Schedule[],
  jobRows: [] as BackgroundJob[],
  approvalRows: [] as PermissionRequest[],
  failGet: false,
  failPermissions: false,
  failApps: false,
  failInterrupt: false,
  interruptHold: null as Promise<void> | null,
  failPrompt: false,
  interrupted: [] as string[],
  prompted: [] as Array<{ sessionID: string; body: unknown }>,
  createdBodies: [] as unknown[],
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

export function resetActivityMock() {
  activityState.sessions = [parent, child]
  activityState.schedules = [{ ...schedule }]
  activityState.jobRows = [
    {
      id: "job_wait",
      sessionID: "ses_child",
      childSessionID: "ses_child",
      kind: "subagent",
      status: "running",
      started: 1_000,
      title: "Review the diff",
    },
    {
      id: "job_run",
      sessionID: "ses_parent",
      kind: "shell",
      status: "running",
      started: 1_500,
      title: "pnpm test",
    },
    {
      id: "job_done",
      sessionID: "ses_child",
      childSessionID: "ses_child",
      kind: "subagent",
      status: "completed",
      started: 2_000,
      finished: 3_000,
      title: "Summarise logs",
    },
    {
      id: "job_err",
      sessionID: "ses_parent",
      kind: "shell",
      status: "error",
      started: 4_000,
      finished: 5_000,
      title: "Image render",
    },
  ]
  activityState.approvalRows = [waitingRequest]
  activityState.failGet = false
  activityState.failPermissions = false
  activityState.failApps = false
  activityState.failInterrupt = false
  activityState.interruptHold = null
  activityState.failPrompt = false
  activityState.interrupted = []
  activityState.prompted = []
  activityState.createdBodies = []

  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (activityState.failGet && method === "GET") return json({ error: { code: "unavailable" } }, 503)

    if (url === "/api/sessions" && method === "GET") return json(activityState.sessions)
    if (url === "/api/jobs" && method === "GET") return json(activityState.jobRows)
    if (url === "/api/permissions" && method === "GET") {
      if (activityState.failPermissions) return json({ error: { code: "unavailable" } }, 503)
      return json({
        requests: activityState.approvalRows, handoffs: [], sessionsChecked: 2, sessionsFailed: 0,
        truncated: false, handoffsSupported: true,
      })
    }
    if (url === "/api/apps" && method === "GET") {
      if (activityState.failApps) return json({ error: { code: "unavailable" } }, 503)
      return json({
        available: true,
        servers: [{ name: "filesystem", status: "connected" }],
        skills: [],
      })
    }
    const eventsMatch = /^\/api\/apps\/([^/]+)\/events$/.exec(url)
    if (eventsMatch && method === "GET") {
      return json({
        name: eventsMatch[1],
        status: "ready",
        eventsCapable: true,
        events: [
          { name: "file-changed", description: "A file changed", delivery: ["push"], requiresArgs: false },
          { name: "file-deleted", description: "A file was deleted", delivery: ["pull"], requiresArgs: false },
          { name: "file-indexed", description: "A file was indexed", delivery: ["push"], requiresArgs: true },
        ],
      })
    }
    const scheduleMatch = /^\/api\/sessions\/([^/]+)\/schedules$/.exec(url)
    if (scheduleMatch && method === "GET") {
      return json(activityState.schedules.filter((row) => row.sessionID === scheduleMatch[1]))
    }
    if (scheduleMatch && method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>
      activityState.createdBodies.push(body)
      const created: Schedule = {
        id: "sch_new",
        sessionID: scheduleMatch[1] ?? "",
        title: String(body.prompt ?? ""),
        prompt: String(body.prompt ?? ""),
        status: "active",
        runCount: 0,
        created: 5_000,
        updated: 5_000,
        ...("every" in body
          ? { triggerKind: "every" as const, triggerDetail: String((body as { every: string }).every) }
          : {}),
        ...("event" in body
          ? {
              triggerKind: "event" as const,
              triggerDetail: `${(body.event as { server: string }).server}:${(body.event as { event: string }).event}`,
            }
          : {}),
        ...(typeof body.timezone === "string" ? { timezone: body.timezone } : {}),
        ...(body.endDate ? { endsAt: Date.parse(String(body.endDate)) } : {}),
      }
      activityState.schedules = [...activityState.schedules, created]
      return json(created, 201)
    }
    const actionMatch = /^\/api\/schedules\/([^/]+)\/(pause|resume)$/.exec(url)
    if (actionMatch && method === "POST") {
      activityState.schedules = activityState.schedules.map((row) =>
        row.id === actionMatch[1]
          ? { ...row, status: actionMatch[2] === "pause" ? "paused" : "active" }
          : row,
      )
      return json(activityState.schedules.find((row) => row.id === actionMatch[1]))
    }
    const interruptMatch = /^\/api\/sessions\/([^/]+)\/interrupt$/.exec(url)
    if (interruptMatch && method === "POST") {
      if (activityState.interruptHold) await activityState.interruptHold
      if (activityState.failInterrupt) return json({ error: { code: "unavailable" } }, 503)
      activityState.interrupted.push(decodeURIComponent(interruptMatch[1] ?? ""))
      return json({ ok: true })
    }
    const promptMatch = /^\/api\/sessions\/([^/]+)\/prompt$/.exec(url)
    if (promptMatch && method === "POST") {
      if (activityState.failPrompt) return json({ error: { code: "unavailable" } }, 503)
      activityState.prompted.push({
        sessionID: decodeURIComponent(promptMatch[1] ?? ""),
        body: JSON.parse(String(init?.body)),
      })
      return json({ id: "msg_1" })
    }
    const deleteMatch = /^\/api\/schedules\/([^/]+)$/.exec(url)
    if (deleteMatch && method === "DELETE") {
      activityState.schedules = activityState.schedules.filter((row) => row.id !== deleteMatch[1])
      return json({ ok: true })
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
}


export function renderPage() {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={["/tasks"]}>
        <Routes>
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/c/:sessionId" element={<p>chat thread</p>} />
          <Route path="/approvals" element={<p>approvals queue</p>} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}
