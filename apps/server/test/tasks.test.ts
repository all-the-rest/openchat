import { describe, expect, it, vi } from "vitest"
import type { BackgroundJob, Schedule } from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

function futureScheduleDate(): string {
  return new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16)
}

async function post(server: TestServer, path: string, cookie: string, body: unknown = {}): Promise<Response> {
  return server.app.request(path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

async function remove(server: TestServer, path: string, cookie: string): Promise<Response> {
  return server.app.request(path, {
    method: "DELETE",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
}

async function seeded(server: TestServer): Promise<{ cookie: string; id: string }> {
  const session = await server.backend.createSession({ title: "Notes", directory: "/workspace" })
  return { cookie: await login(server), id: session.id }
}

async function schedulesOf(server: TestServer, cookie: string, id: string): Promise<Schedule[]> {
  return json<Schedule[]>(
    await server.app.request(`/api/sessions/${id}/schedules`, { headers: { cookie } }),
  )
}

describe("task routes", () => {
  it("requires a session for every route", async () => {
    const server = makeServer()
    const id = (await server.backend.createSession({ title: "Notes", directory: "/workspace" })).id
    const paths = [
      `/api/sessions/${id}/schedules`,
      "/api/jobs",
      `/api/schedules/${id}/pause`,
      `/api/schedules/${id}/resume`,
    ]
    for (const path of paths) {
      const method = path.includes("/pause") || path.includes("/resume") ? "POST" : "GET"
      const response = await server.app.request(path, {
        method,
        headers: { "content-type": "application/json" },
        body: method === "POST" ? "{}" : undefined,
      })
      expect(response.status).toBe(401)
      expect(await json<{ error: { code: string } }>(response)).toMatchObject({
        error: { code: "unauthorized" },
      })
    }
    const deleted = await remove(server, `/api/schedules/${id}`, "")
    expect(deleted.status).toBe(401)
  })

  it("lists schedules of one session", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)
    await server.backend.createSchedule({
      sessionID: id,
      prompt: "Weekly summary",
      ends: { after: "10 minutes" },
    })

    const response = await server.app.request(`/api/sessions/${id}/schedules`, {
      headers: { cookie },
    })
    expect(response.status).toBe(200)
    expect(await json<Schedule[]>(response)).toMatchObject([
      { sessionID: id, prompt: "Weekly summary", status: "active", runCount: 0 },
    ])
  })

  it("rejects a schedule body without a prompt with 400 invalid_request", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)
    const response = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      ends: { after: "10 minutes" },
    })
    expect(response.status).toBe(400)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "invalid_request" },
    })
    // The rejected body never reached the backend store.
    expect(await schedulesOf(server, cookie, id)).toEqual([])
  })

  it("rejects malformed ends and an unknown session", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)
    for (const body of [
      { prompt: "Run it", ends: {} },
      { prompt: "Run it", ends: { after: "91 days" } },
      { prompt: "Run it", ends: { after: "5 minutes", at: futureScheduleDate() } },
    ]) {
      const response = await post(server, `/api/sessions/${id}/schedules`, cookie, body)
      expect(response.status).toBe(400)
      expect((await json<{ error: { code: string } }>(response)).error.code).toBe("invalid_request")
    }
    const unknown = await post(server, "/api/sessions/ses_unknown/schedules", cookie, {
      prompt: "Run it",
      ends: { after: "5 minutes" },
    })
    expect(unknown.status).toBe(404)
    expect((await json<{ error: { code: string } }>(unknown)).error.code).toBe("not_found")
  })

  it("creates, pauses, resumes and deletes a schedule", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)

    const created = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "Weekly summary",
      ends: { at: futureScheduleDate() },
    })
    expect(created.status).toBe(201)
    const row = await json<Schedule>(created)
    expect(row).toMatchObject({ id: "sch_1", sessionID: id, status: "active" })

    const paused = await post(server, `/api/schedules/${row.id}/pause`, cookie)
    expect(paused.status).toBe(200)
    expect((await json<Schedule>(paused)).status).toBe("paused")
    const resumed = await post(server, `/api/schedules/${row.id}/resume`, cookie)
    expect((await json<Schedule>(resumed)).status).toBe("active")

    const removed = await remove(server, `/api/schedules/${row.id}`, cookie)
    expect(removed.status).toBe(200)
    expect(await json<{ ok: boolean }>(removed)).toEqual({ ok: true })
    expect(await schedulesOf(server, cookie, id)).toEqual([])
  })

  it("returns 404 not_found when pausing an unknown schedule", async () => {
    const server = makeServer()
    const { cookie } = await seeded(server)
    const response = await post(server, "/api/schedules/sch_unknown/pause", cookie)
    expect(response.status).toBe(404)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "not_found" },
    })
  })

  it("creates recurring and event schedules through the shared schema", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)

    const futureEndDate = futureScheduleDate()
    const recurring = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "Hourly check",
      every: "1 hour",
      timezone: "+02:00",
      endDate: futureEndDate,
    })
    expect(recurring.status).toBe(201)
    expect(await json<Schedule>(recurring)).toMatchObject({
      triggerKind: "every",
      triggerDetail: "1 hour",
      timezone: "+02:00",
      status: "active",
    })

    const event = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "On change",
      event: { server: "filesystem", event: "file-changed" },
    })
    expect(event.status).toBe(201)
    expect(await json<Schedule>(event)).toMatchObject({
      triggerKind: "event",
      triggerDetail: "filesystem:file-changed",
    })

    const iana = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "x",
      every: "1 hour",
      timezone: "Europe/Berlin",
    })
    expect(iana.status).toBe(201)

    for (const body of [
      { prompt: "x", every: "1 hour", cron: "0 9 * * 1" },
      { prompt: "x", every: "1 hour", timezone: "../etc" },
      { prompt: "x", ends: { after: "5 minutes" }, endDate: futureEndDate },
    ]) {
      const rejected = await post(server, `/api/sessions/${id}/schedules`, cookie, body)
      expect(rejected.status).toBe(400)
    }
    expect(await schedulesOf(server, cookie, id)).toHaveLength(3)
  })

  it("discovers MCP server events and requires auth", async () => {
    const server = makeServer()
    const { cookie } = await seeded(server)
    const anonymous = await server.app.request("/api/apps/filesystem/events")
    expect(anonymous.status).toBe(401)

    const response = await server.app.request("/api/apps/filesystem/events", {
      headers: { cookie },
    })
    expect(response.status).toBe(200)
    expect(await json<{ eventsCapable: boolean; events: Array<{ name: string; requiresArgs: boolean }> }>(response))
      .toMatchObject({
        eventsCapable: true,
        events: [
          { name: "file-changed", requiresArgs: false },
          { name: "file-deleted", requiresArgs: false },
          { name: "file-indexed", requiresArgs: true },
        ],
      })

    const missing = await server.app.request("/api/apps/nope/events", { headers: { cookie } })
    expect(missing.status).toBe(404)
  })

  it("seeds a job through the fake-mode control and rejects malformed rows", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)

    const anonymous = await post(server, "/api/__fake/job", "", {
      id: "job_anon", sessionID: id, kind: "shell", status: "running", started: 1,
    })
    expect(anonymous.status).toBe(401)

    for (const body of [
      { id: "j1", sessionID: id, kind: "bogus", status: "running", started: 1 },
      { id: "j1", sessionID: id, kind: "shell", status: "weird", started: 1 },
      { id: "j1", sessionID: id, kind: "shell", status: "running", started: -5 },
      { sessionID: id, kind: "shell", status: "running", started: 1 },
      { id: "j1", sessionID: id, kind: "shell", status: "completed", started: 10, finished: 5 },
      { id: "j1", sessionID: id, kind: "shell", status: "completed", started: 10, finished: -1 },
      { id: "x".repeat(257), sessionID: id, kind: "shell", status: "running", started: 1 },
      { id: "j1", sessionID: "x".repeat(257), kind: "shell", status: "running", started: 1 },
      { id: "j1", sessionID: id, kind: "shell", status: "running", started: 1, title: "x".repeat(257) },
      { id: "j1", sessionID: id, kind: "subagent", status: "running", started: 1, childSessionID: "x".repeat(257) },
    ]) {
      const rejected = await post(server, "/api/__fake/job", cookie, body)
      expect(rejected.status).toBe(400)
    }

    const seededJob = await post(server, "/api/__fake/job", cookie, {
      id: "job_seeded",
      sessionID: id,
      kind: "subagent",
      status: "running",
      started: 123,
      title: "Seeded via control",
    })
    expect(seededJob.status).toBe(201)
    // Duplicate ids are rejected by the fake store (documented semantics).
    const duplicate = await post(server, "/api/__fake/job", cookie, {
      id: "job_seeded",
      sessionID: id,
      kind: "subagent",
      status: "running",
      started: 124,
    })
    expect(duplicate.status).toBe(400)
    const jobs = await json<BackgroundJob[]>(
      await server.app.request("/api/jobs", { headers: { cookie } }),
    )
    expect(jobs).toMatchObject([{ id: "job_seeded", title: "Seeded via control" }])
  })

  it("lists running jobs first", async () => {
    const seededJobs: BackgroundJob[] = [
      { id: "job_done", sessionID: "ses_one", kind: "shell", status: "completed", started: 2_000 },
      { id: "job_run", sessionID: "ses_one", kind: "subagent", status: "running", started: 1_000 },
    ]
    const server = makeServer({ seedJobs: seededJobs })
    const { cookie } = await seeded(server)
    const response = await server.app.request("/api/jobs", { headers: { cookie } })
    expect(response.status).toBe(200)
    expect((await json<BackgroundJob[]>(response)).map((job) => job.id)).toEqual([
      "job_run",
      "job_done",
    ])
  })

  it("settles a running subagent job when its child session is interrupted", async () => {
    const server = makeServer({ now: () => 5_000 })
    const { cookie, id } = await seeded(server)
    const created = await post(server, "/api/__fake/job", cookie, {
      id: "job_child_stop",
      sessionID: id,
      childSessionID: "ses_child_stop",
      kind: "subagent",
      status: "running",
      started: 1_000,
      title: "Child task",
    })
    expect(created.status).toBe(201)

    const stop = await post(server, "/api/sessions/ses_child_stop/interrupt", cookie)
    expect(stop.status).toBe(200)
    const jobs = await json<BackgroundJob[]>(
      await server.app.request("/api/jobs", { headers: { cookie } }),
    )
    expect(jobs.find((job) => job.id === "job_child_stop")).toMatchObject({
      status: "cancelled",
      finished: 5_000,
    })
  })

  it("lists a schedule's runs (seeded synthetic history on the fake)", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)
    const created = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "Summarise the notes",
      ends: { after: "1 hour" },
    })
    expect(created.status).toBe(201)
    const schedule = await json<Schedule>(created)

    const runs = await server.app.request(`/api/schedules/${schedule.id}/runs`, {
      headers: { cookie },
    })
    expect(runs.status).toBe(200)
    const rows = await json<Array<{ run: number; outcome: string }>>(runs)
    expect(rows.map((row) => row.run)).toEqual([3, 2, 1])
    expect(rows.map((row) => row.outcome)).toEqual(["ok", "error", "ok"])

    const limited = await server.app.request(`/api/schedules/${schedule.id}/runs?limit=2`, {
      headers: { cookie },
    })
    expect(limited.status).toBe(200)
    expect((await json<Array<{ run: number }>>(limited)).map((row) => row.run)).toEqual([3, 2])
  })

  it("rejects invalid run limits and unknown schedules", async () => {
    const server = makeServer()
    const { cookie, id } = await seeded(server)
    const created = await post(server, `/api/sessions/${id}/schedules`, cookie, {
      prompt: "Summarise the notes",
      ends: { after: "1 hour" },
    })
    const schedule = await json<Schedule>(created)

    for (const limit of ["abc", "0", "-1", "2.5"]) {
      const response = await server.app.request(
        `/api/schedules/${schedule.id}/runs?limit=${limit}`,
        { headers: { cookie } },
      )
      expect(response.status).toBe(400)
      expect(await json(response)).toMatchObject({ error: { code: "invalid_request" } })
    }

    const missing = await server.app.request("/api/schedules/sch_unknown/runs", {
      headers: { cookie },
    })
    expect(missing.status).toBe(404)
    expect(await json(missing)).toMatchObject({ error: { code: "not_found" } })
  })

  it("maps a host without run history to 501", async () => {
    const server = makeServer()
    const { cookie } = await seeded(server)
    vi.spyOn(server.backend, "listAutomationRuns").mockRejectedValue(
      new BackendError("unsupported", "The host keeps no schedule run history"),
    )

    const response = await server.app.request("/api/schedules/sch_1/runs", {
      headers: { cookie },
    })
    expect(response.status).toBe(501)
    expect(await json(response)).toMatchObject({ error: { code: "unsupported" } })
  })
})
