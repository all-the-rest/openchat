import { describe, expect, it } from "vitest"
import type { BackgroundJob } from "@openchat/contracts"
import type { JobInfo } from "@opencode/client"
import { BackendError, FakeBackend } from "../src"
import { normalizeJob } from "../src/live-tasks"

const WORKSPACE = "/workspace"

const HOST_JOBS = [
  {
    kind: "subagent",
    id: "job_child",
    sessionID: "ses_one",
    status: "completed",
    time: { started: 1_000, completed: 2_000 },
    childSessionID: "ses_child",
    agent: "build",
    description: "Review the diff",
  },
  {
    kind: "shell",
    id: "job_shell",
    sessionID: "ses_one",
    status: "running",
    time: { started: 500 },
    shellID: "sh_1",
    command: "pnpm test",
  },
  {
    kind: "image",
    id: "job_image",
    sessionID: "ses_one",
    status: "error",
    time: { started: 300, completed: 400 },
    path: "/workspace/out.png",
    model: "image/model",
  },
]


describe("fake task store", () => {
  const makeBackend = (seedJobs: readonly BackgroundJob[] = []) =>
    new FakeBackend({ delayMs: 0, now: () => 1_000, seedJobs })

  it("creates, lists, pauses, resumes and deletes against the injected clock", async () => {
    const backend = makeBackend()
    await backend.createSession({ title: "Notes", directory: WORKSPACE })

    const created = await backend.createSchedule({
      sessionID: "ses_1",
      prompt: "Summarise the notes",
      ends: { after: "15 minutes" },
    })
    expect(created).toMatchObject({
      id: "sch_1",
      status: "active",
      runCount: 0,
      created: 1_000,
      nextRunAt: 1_000 + 15 * 60_000,
    })
    expect((await backend.listSchedules("ses_1"))[0]).toEqual(created)

    expect((await backend.pauseSchedule("sch_1")).status).toBe("paused")
    expect((await backend.listSchedules("ses_1"))[0]?.status).toBe("paused")
    expect((await backend.resumeSchedule("sch_1")).status).toBe("active")
    await backend.deleteSchedule("sch_1")
    expect(await backend.listSchedules("ses_1")).toEqual([])
  })

  it("keeps schedules of different sessions separate", async () => {
    const backend = makeBackend()
    await backend.createSession({ title: "A", directory: WORKSPACE })
    await backend.createSession({ title: "B", directory: WORKSPACE })
    await backend.createSchedule({ sessionID: "ses_1", prompt: "one", ends: { after: "5 minutes" } })
    await backend.createSchedule({ sessionID: "ses_2", prompt: "two", ends: { after: "5 minutes" } })
    expect((await backend.listSchedules("ses_1")).map((row) => row.prompt)).toEqual(["one"])
  })

  it("refuses an unknown session and an unknown id", async () => {
    const backend = makeBackend()
    const noSession = await backend
      .createSchedule({ sessionID: "ses_missing", prompt: "x", ends: { after: "5 minutes" } })
      .catch((error: unknown) => error)
    expect((noSession as BackendError).code).toBe("not_found")

    for (const action of [
      () => backend.pauseSchedule("sch_missing"),
      () => backend.resumeSchedule("sch_missing"),
      () => backend.deleteSchedule("sch_missing"),
    ]) {
      const failure = await action().catch((error: unknown) => error)
      expect((failure as BackendError).code).toBe("not_found")
    }
  })

  it("stores every/cron/event timings with their honest derived fields", async () => {
    const backend = makeBackend()
    await backend.createSession({ title: "Notes", directory: WORKSPACE })

    const every = await backend.createSchedule({
      sessionID: "ses_1",
      prompt: "Hourly check",
      every: "2 hours",
      timezone: "+02:00",
      endDate: "2027-01-01T00:00",
    })
    expect(every).toMatchObject({
      triggerKind: "every",
      triggerDetail: "2 hours",
      timezone: "+02:00",
      nextRunAt: 1_000 + 2 * 3_600_000,
      endsAt: Date.parse("2027-01-01T00:00"),
    })

    const cron = await backend.createSchedule({
      sessionID: "ses_1",
      prompt: "Weekday check",
      cron: "0 9 * * 1-5",
    })
    expect(cron.triggerKind).toBe("cron")
    expect(cron.triggerDetail).toBe("0 9 * * 1-5")
    expect(cron.nextRunAt).toBeUndefined()

    const event = await backend.createSchedule({
      sessionID: "ses_1",
      prompt: "On file change",
      event: { server: "filesystem", event: "file-changed" },
    })
    expect(event.triggerKind).toBe("event")
    expect(event.triggerDetail).toBe("filesystem:file-changed")
    expect(event.nextRunAt).toBeUndefined()

    const listed = await backend.listSchedules("ses_1")
    expect(listed.map((row) => row.triggerKind)).toEqual(["every", "cron", "event"])
  })

  it("rejects the same invalid timings the contract schema rejects", async () => {
    const backend = makeBackend()
    await backend.createSession({ title: "Notes", directory: WORKSPACE })
    for (const input of [
      { sessionID: "ses_1", prompt: "x", cron: "60 * * * *" },
      { sessionID: "ses_1", prompt: "x", cron: "0 9 * * 5-1" },
      { sessionID: "ses_1", prompt: "x", every: "30 seconds" },
      { sessionID: "ses_1", prompt: "x", ends: { at: "2020-01-01T09:30" } },
      { sessionID: "ses_1", prompt: "x", every: "1 hour", endDate: "2020-01-01T09:30" },
    ]) {
      const failure = await backend.createSchedule(input).catch((error: unknown) => error)
      expect((failure as BackendError).code).toBe("invalid")
    }
    expect(await backend.listSchedules("ses_1")).toEqual([])
  })

  it("discovers the seeded filesystem server's push events", async () => {
    const backend = makeBackend()
    const discovery = await backend.listMcpServerEvents("filesystem")
    expect(discovery.eventsCapable).toBe(true)
    // One selectable push event, one non-push, one push needing args.
    expect(discovery.events).toEqual([
      { name: "file-changed", description: "A workspace file changed.", delivery: ["push"], requiresArgs: false },
      { name: "file-deleted", description: "A workspace file was deleted.", delivery: ["pull"], requiresArgs: false },
      { name: "file-indexed", description: "A workspace file was indexed.", delivery: ["push"], requiresArgs: true },
    ])
    const other = await backend.listMcpServerEvents("github")
    expect(other.eventsCapable).toBe(false)
    expect(other.events).toEqual([])
  })

  it("caps seeded jobs and rejects duplicate ids", async () => {
    const backend = makeBackend()
    const job = (id: string): BackgroundJob => ({
      id, sessionID: "ses_1", kind: "shell", status: "running", started: 1,
    })
    backend.seedJob(job("job_1"))
    expect(() => backend.seedJob(job("job_1"))).toThrowError(
      expect.objectContaining({ code: "invalid" }),
    )
    for (let index = 2; index <= 200; index += 1) backend.seedJob(job(`job_${index}`))
    expect((await backend.listJobs()).length).toBe(200)
    expect(() => backend.seedJob(job("job_201"))).toThrowError(
      expect.objectContaining({ code: "invalid" }),
    )
  })

  it("lists seeded jobs with running ones first", async () => {
    const backend = makeBackend(HOST_JOBS.map((job) => normalizeJob(job as unknown as JobInfo)))
    const jobs = await backend.listJobs()
    expect(jobs.map((job) => job.status)).toEqual(["running", "completed", "error"])
    // The store returns copies, so a caller cannot mutate its fixture.
    const first = jobs[0]
    if (first) first.status = "cancelled"
    expect((await backend.listJobs())[0]?.status).toBe("running")
  })

  it("settles only the interrupted session's running subagent jobs", async () => {
    const backend = makeBackend([
      {
        id: "job_child",
        sessionID: "ses_parent",
        childSessionID: "ses_child",
        kind: "subagent",
        status: "running",
        started: 500,
        title: "Child work",
      },
      {
        id: "job_hans",
        sessionID: "ses_child",
        kind: "subagent",
        status: "running",
        started: 600,
        title: "Hans-shaped child",
      },
      {
        id: "job_other",
        sessionID: "ses_parent",
        childSessionID: "ses_other",
        kind: "subagent",
        status: "running",
        started: 700,
        title: "Other",
      },
      {
        id: "job_shell",
        sessionID: "ses_child",
        childSessionID: "ses_child",
        kind: "shell",
        status: "running",
        started: 800,
        title: "Shell",
      },
      {
        id: "job_done",
        sessionID: "ses_parent",
        childSessionID: "ses_child",
        kind: "subagent",
        status: "completed",
        started: 100,
        finished: 200,
        title: "Done",
      },
      {
        id: "job_stopped",
        sessionID: "ses_parent",
        childSessionID: "ses_child",
        kind: "subagent",
        status: "cancelled",
        started: 150,
        finished: 250,
        title: "Stopped",
      },
    ])
    await backend.interrupt("ses_child")
    const byID = new Map((await backend.listJobs()).map((job) => [job.id, job]))
    expect(byID.get("job_child")).toMatchObject({ status: "cancelled", finished: 1_000 })
    expect(byID.get("job_hans")).toMatchObject({ status: "cancelled", finished: 1_000 })
    expect(byID.get("job_other")?.status).toBe("running")
    expect(byID.get("job_other")?.finished).toBeUndefined()
    expect(byID.get("job_shell")?.status).toBe("running")
    expect(byID.get("job_done")).toMatchObject({ status: "completed", finished: 200 })
    expect(byID.get("job_stopped")).toMatchObject({ status: "cancelled", finished: 250 })
  })

  it("never gives a settled job a finish time before its seeded start", async () => {
    const backend = makeBackend([
      {
        id: "job_future",
        sessionID: "ses_child",
        childSessionID: "ses_child",
        kind: "subagent",
        status: "running",
        started: 5_000,
      },
    ])
    await backend.interrupt("ses_child")
    expect((await backend.listJobs())[0]).toMatchObject({
      status: "cancelled",
      finished: 5_000,
    })
  })
})
