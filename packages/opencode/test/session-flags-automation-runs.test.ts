import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"
import { SESSION_ROW, hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

describe("fake session flags (#80)", () => {
  it("round-trips pin/archive flags and keeps unset ones", async () => {
    const backend = new FakeBackend()
    const created = await backend.createSession({ title: "Chat", directory: "/workspace" })
    expect(created.pinned).toBe(false)
    expect(created.archived).toBe(false)

    const pinned = await backend.setSessionFlags(created.id, { pinned: true })
    expect(pinned.pinned).toBe(true)
    expect(pinned.archived).toBe(false)

    const both = await backend.setSessionFlags(created.id, { archived: true, pinned: false })
    expect(both.archived).toBe(true)
    expect(both.pinned).toBe(false)

    const listed = await backend.listSessions()
    expect(listed.find((session) => session.id === created.id)?.archived).toBe(true)
  })

  it("rejects an empty update and an unknown session", async () => {
    const backend = new FakeBackend()
    const created = await backend.createSession({ title: "Chat", directory: "/workspace" })
    await rejectsWith(backend.setSessionFlags(created.id, {}), "invalid")
    await rejectsWith(backend.setSessionFlags("ses_missing", { pinned: true }), "not_found")
  })

  it("seeds deterministic synthetic runs for its schedules (#77)", async () => {
    const backend = new FakeBackend()
    const created = await backend.createSession({ title: "Chat", directory: "/workspace" })
    const schedule = await backend.createSchedule({
      sessionID: created.id,
      prompt: "Summarise",
      ends: { after: "1 hour" },
    })
    const runs = await backend.listAutomationRuns(schedule.id)
    // Newest first; run 2 failed, run 3 carries an output preview and a
    // message link. Timestamps derive from the schedule's creation instant.
    expect(runs.map((run) => run.run)).toEqual([3, 2, 1])
    expect(runs[0]).toMatchObject({
      automationId: schedule.id,
      outcome: "ok",
      error: null,
      messageID: `msg_${schedule.id}_run_3`,
      startedAt: schedule.created + 7_200_000,
      durationMs: 4_200,
    })
    expect(runs[0]?.output).toContain("Summary ready.")
    expect(runs[1]).toMatchObject({ outcome: "error", output: null, messageID: null })
    expect(runs[1]?.error).toContain("did not answer")
    expect(runs[2]).toMatchObject({ outcome: "ok", durationMs: 95_000 })

    // Deterministic: a second read answers the same rows, and limit slices
    // the newest first.
    expect(await backend.listAutomationRuns(schedule.id)).toEqual(runs)
    expect((await backend.listAutomationRuns(schedule.id, 2)).map((run) => run.run)).toEqual([3, 2])
    await rejectsWith(backend.listAutomationRuns("sch_missing"), "not_found")
  })
})

describe("hans session flags (#80)", () => {
  it("maps pinned/archived from session rows, defaulting malformed to false", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        data: [
          { ...SESSION_ROW, pinned: true, archived: true },
          { ...SESSION_ROW, id: "s2", pinned: "yes" },
        ],
      }),
    )
    const listed = await backend.listSessions()
    expect(listed[0]?.pinned).toBe(true)
    expect(listed[0]?.archived).toBe(true)
    expect(listed[1]?.pinned).toBe(false)
    expect(listed[1]?.archived).toBe(false)
  })

  it("PATCHes only the flags given and answers the normalized row", async () => {
    const { backend, calls } = hansBackend(() =>
      jsonResponse({ ...SESSION_ROW, pinned: true, archived: false }),
    )
    const flagged = await backend.setSessionFlags("s1", { pinned: true })
    expect(flagged.pinned).toBe(true)
    expect(calls[0]?.method).toBe("PATCH")
    expect(calls[0]?.url).toBe("http://hans.internal:8787/api/sessions/s1")
    expect(calls[0]?.body).toEqual({ pinned: true })
  })

  it("rejects dot-segment and empty session ids before any request", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse(SESSION_ROW))
    for (const bad of ["..", ".", ""]) {
      const error = await rejectsWith(backend.setSessionFlags(bad, { pinned: true }), "invalid")
      expect(error.message).toContain("session id")
    }
    expect(calls).toHaveLength(0)
  })

  it("rejects an empty update locally and maps the host 400 for unknown fields", async () => {
    const { backend, calls } = hansBackend(() =>
      jsonResponse({ message: "unknown field: pinned" }, 400),
    )
    await rejectsWith(backend.setSessionFlags("s1", {}), "invalid")
    expect(calls).toHaveLength(0)
    const error = await rejectsWith(backend.setSessionFlags("s1", { pinned: true }), "invalid")
    expect(error.message).toContain("unknown field")
  })
})

describe("hans automation runs (#77)", () => {
  const RUN_ROW = {
    id: 42,
    automationId: "aut-1",
    run: 3,
    trigger: "manual",
    action: "prompt",
    startedAt: 1_000,
    finishedAt: 1_600,
    durationMs: 600,
    outcome: "ok",
    output: "done s3cret-pw end",
    error: null,
    messageId: "m-9",
  }

  it("maps runs with sanitized bounded previews and nulls for absent ones", async () => {
    const { backend, calls } = hansBackend(() =>
      jsonResponse({
        data: [
          RUN_ROW,
          {
            ...RUN_ROW,
            id: 43,
            run: 2,
            outcome: "error",
            output: null,
            error: "x".repeat(3_000),
            messageId: null,
            durationMs: undefined,
          },
          { run: 1 },
          { ...RUN_ROW, id: 44, automationId: "a".repeat(201) },
        ],
      }),
    )
    const runs = await backend.listAutomationRuns("aut-1")
    expect(calls[0]?.url).toContain("/api/automations/aut-1/runs?limit=20")
    expect(runs).toHaveLength(2)
    expect(runs[0]).toEqual({
      id: "42",
      automationId: "aut-1",
      run: 3,
      trigger: "manual",
      action: "prompt",
      startedAt: 1_000,
      finishedAt: 1_600,
      durationMs: 600,
      outcome: "ok",
      output: "done [redacted] end",
      error: null,
      messageID: "m-9",
    })
    expect(runs[1]?.output).toBeNull()
    expect(runs[1]?.messageID).toBeNull()
    // The preview bound is exact: 2000 code units including the ellipsis.
    expect(runs[1]?.error?.length).toBe(2_000)
    expect(runs[1]?.error?.endsWith("…")).toBe(true)
    expect(runs[1]?.durationMs).toBe(600)
  })

  it("clamps the limit into Hans' 1..100 contract instead of sending invalid values", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ data: [] }))
    await backend.listAutomationRuns("aut-1", 250)
    await backend.listAutomationRuns("aut-1", 0)
    await backend.listAutomationRuns("aut-1", 7)
    expect(calls.map((call) => call.url)).toEqual([
      "http://hans.internal:8787/api/automations/aut-1/runs?limit=100",
      "http://hans.internal:8787/api/automations/aut-1/runs?limit=1",
      "http://hans.internal:8787/api/automations/aut-1/runs?limit=7",
    ])
  })

  it("rejects dot-segment and empty schedule ids before any request", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ data: [] }))
    for (const bad of ["..", ".", ""]) {
      const error = await rejectsWith(backend.listAutomationRuns(bad), "invalid")
      expect(error.message).toContain("schedule id")
    }
    expect(calls).toHaveLength(0)
  })

  it("maps tagged disabled automations to unsupported and unknown ones to not_found", async () => {
    const disabled = hansBackend(() =>
      jsonResponse({ _tag: "AutomationsDisabled", message: "automations are disabled" }, 403),
    )
    const error = await rejectsWith(disabled.backend.listAutomationRuns("aut-1"), "unsupported")
    expect(error.message).toContain("disabled")

    const missing = hansBackend(() => jsonResponse({ _tag: "NotFoundError" }, 404))
    await rejectsWith(missing.backend.listAutomationRuns("aut-missing"), "not_found")
  })
})
