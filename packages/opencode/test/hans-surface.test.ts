import { describe, expect, it } from "vitest"
import { BackendError } from "../src/errors"
import { currentHansUser, runWithHansUser } from "../src/hans-identity"
import { waitFor } from "./hans-helpers"
import {
  SESSION_ROW,
  hansBackend,
  jsonResponse,
  sseResponse,
  watchEvents,
} from "./hans-helpers"

async function rejectsWith(promise: Promise<unknown>, code: string): Promise<BackendError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(BackendError)
    const backendError = error as BackendError
    expect(backendError.code).toBe(code)
    return backendError
  }
  throw new Error(`expected rejection with ${code}`)
}

const AUTOMATION = {
  id: "aut-1",
  username: "svc",
  sessionId: "s1",
  name: "Check inbox",
  trigger: { type: "at", at: "2026-12-15T10:00:00.000Z" },
  action: { type: "prompt", prompt: "Check inbox" },
  status: "active",
  nextDueAt: 1_900_000,
  expiresAt: 2_000_000,
  runCount: 2,
  lastRunAt: 1_500_000,
  lastOutcome: "error",
  lastOutput: "provider failed",
  createdAt: 1_000_000,
  updatedAt: 1_500_000,
}

describe("HansBackend agents, models and context", () => {
  it("lists agents without prompt or tools and synthesizes the configured model", async () => {
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/api/agents")) {
        return jsonResponse({
          data: [
            {
              id: "build",
              description: "Builds things",
              prompt: "SECRET PROMPT",
              tools: ["bash", "SECRET_TOOL"],
              canSpawn: true,
            },
            { id: "plan", description: "Plans", prompt: "hidden", tools: [] },
            { id: "" },
          ],
          default: "build",
        })
      }
      if (call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      if (call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({ sessionId: "s1", usage: null, streaming: false })
      }
      if (call.url.endsWith("/api/models")) {
        return jsonResponse({ data: [], default: null })
      }
      if (call.url.endsWith("/s1")) return jsonResponse({ ...SESSION_ROW, messages: [] })
      return jsonResponse({}, 404)
    })
    const agents = await backend.listAgents()
    expect(agents).toEqual([
      { id: "build", name: "build", description: "Builds things" },
      { id: "plan", name: "plan", description: "Plans" },
    ])
    expect(JSON.stringify(agents)).not.toContain("SECRET")

    const models = await backend.listModels()
    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      id: "fake-model",
      providerID: "hans",
      providerName: "Hans",
      default: true,
      variants: [],
      capabilities: { tools: true, reasoning: true, image: false },
    })
    expect(await backend.hostDefaultModel()).toEqual(models[0])
    expect(await backend.sessionContext("s1")).toEqual({ usage: null, streaming: false })
    expect((await rejectsWith(backend.sessionContext("gone"), "not_found")).code).toBe(
      "not_found",
    )

    const withoutModel = hansBackend(() => jsonResponse({}), { model: undefined })
    expect(await withoutModel.backend.listModels()).toEqual([])
    expect(await withoutModel.backend.hostDefaultModel()).toBeNull()
  })
})

describe("HansBackend unsupported surface", () => {
  it("answers unsupported or empty for every unported capability", async () => {
    const { backend } = hansBackend(() => jsonResponse({}))
    expect(await backend.listForms("s1")).toEqual([])

    const unsupported: Array<[string, () => Promise<unknown>]> = [
      ["hans#64", () => backend.putInstruction("s1", "k", "v")],
      ["hans#60", () => backend.startProviderOAuth({ providerID: "p", methodID: "m" })],
      ["hans#60", () => backend.providerOAuthStatus({ providerID: "p", attemptID: "a" })],
      ["hans#60", () => backend.completeProviderOAuth({ providerID: "p", attemptID: "a" })],
      ["hans#60", () => backend.cancelProviderOAuth({ providerID: "p", attemptID: "a" })],
    ]
    for (const [needle, call] of unsupported) {
      const error = await rejectsWith(call(), "unsupported")
      expect(error.message).toContain(needle)
    }
  })

  it("fans out subscribed events to every subscriber and closes on abort", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        { type: "assistant", message: { id: 2, role: "assistant", content: "hello" } },
        { type: "done" },
      ]),
    )
    const first = watchEvents(backend)
    const second = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => first.events.some((event) => event.type === "session.execution.succeeded"),
        "first subscriber",
      )
      await waitFor(
        () => second.events.some((event) => event.type === "session.execution.succeeded"),
        "second subscriber",
      )
      expect(first.events.map((event) => event.type)).toEqual(
        second.events.map((event) => event.type),
      )
      expect(first.events.every((event) => event.id.startsWith("hans-"))).toBe(true)
    } finally {
      first.stop()
      second.stop()
    }
    const controller = new AbortController()
    controller.abort()
    const iterator = backend.subscribe(controller.signal)[Symbol.asyncIterator]()
    expect((await iterator.next()).done).toBe(true)
  })
})

describe("HansBackend schedules on automations", () => {
  it("creates, lists, pauses, resumes and deletes prompt automations", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/sessions/s1")) return jsonResponse({ ...SESSION_ROW })
      if (call.method === "GET" && call.url.endsWith("/api/automations")) {
        return jsonResponse({
          data: [
            AUTOMATION,
            { ...AUTOMATION, id: "other", sessionId: "s2" },
            {
              ...AUTOMATION,
              id: "shell",
              action: { type: "shell", command: "ls" },
            },
            {
              ...AUTOMATION,
              id: "targeted",
              action: {
                type: "prompt",
                prompt: "Check target",
                to: { session: "s2" },
              },
            },
          ],
        })
      }
      if (call.method === "POST" && call.url.endsWith("/api/automations")) {
        return jsonResponse(AUTOMATION, 201)
      }
      if (call.method === "POST" && call.url.endsWith("/pause")) {
        return jsonResponse({ ...AUTOMATION, status: "paused" })
      }
      if (call.method === "POST" && call.url.endsWith("/resume")) {
        return jsonResponse({ ...AUTOMATION, status: "active" })
      }
      if (call.method === "DELETE") return jsonResponse({ ok: true })
      return jsonResponse({}, 404)
    }, { now: () => 1_000_000 })

    const listed = await backend.listSchedules("s1")
    expect(listed.map((schedule) => schedule.id)).toEqual(["aut-1", "targeted"])
    expect(listed[0]).toEqual({
      id: "aut-1",
      sessionID: "s1",
      title: "Check inbox",
      prompt: "Check inbox",
      status: "active",
      triggerKind: "once",
      nextRunAt: 1_900_000,
      endsAt: 2_000_000,
      runCount: 2,
      lastRunAt: 1_500_000,
      lastOutcome: "error",
      lastError: "provider failed",
      created: 1_000_000,
      updated: 1_500_000,
    })

    const created = await backend.createSchedule({
      sessionID: "s1",
      prompt: "Check inbox",
      ends: { after: "15 minutes" },
    })
    expect(created.id).toBe("aut-1")
    const createCall = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    )
    expect(createCall?.body).toEqual({
      name: "Check inbox",
      sessionId: "s1",
      trigger: { type: "at", at: new Date(1_900_000).toISOString() },
      action: { type: "prompt", prompt: "Check inbox" },
    })
    const ends = 2_500_000
    const absolute = await backend.createSchedule({
      sessionID: "s1",
      prompt: "Later",
      ends: { at: new Date(ends).toISOString() },
    })
    expect(absolute.id).toBe("aut-1")
    const absoluteCall = calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    )[1]
    expect(absoluteCall?.body).toMatchObject({
      trigger: { type: "at", at: new Date(ends).toISOString() },
    })
    const longPrompt = "a".repeat(81)
    await backend.createSchedule({ sessionID: "s1", prompt: longPrompt, ends: { after: "1 hour" } })
    const longCall = calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    ).at(-1)
    expect((longCall?.body as { name: string }).name).toBe(`${"a".repeat(79)}…`)
    await rejectsWith(
      backend.createSchedule({ sessionID: "s1", prompt: "Bad", ends: {} }),
      "invalid",
    )

    expect((await backend.pauseSchedule("aut-1")).status).toBe("paused")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/automations/aut-1/pause")
    expect((await backend.resumeSchedule("aut-1")).status).toBe("active")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/automations/aut-1/resume")
    await backend.deleteSchedule("aut-1")
    expect(calls.at(-1)?.method).toBe("DELETE")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/automations/aut-1")
  })

  it("creates every/cron/event automations with tz and expires forwarded", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/automations")) {
        return jsonResponse({
          data: [
            {
              ...AUTOMATION,
              id: "rec",
              tz: "America/Argentina/Buenos_Aires",
              trigger: { type: "every", seconds: 3600 },
              nextDueAt: 4_600_000,
              expiresAt: 9_000_000,
            },
            {
              ...AUTOMATION,
              id: "evt",
              trigger: { type: "event", server: "web", event: "ping" },
              nextDueAt: null,
            },
          ],
        })
      }
      if (call.method === "POST" && call.url.endsWith("/api/automations")) {
        return jsonResponse(AUTOMATION, 201)
      }
      return jsonResponse({}, 404)
    }, { now: () => 1_000_000 })

    const listed = await backend.listSchedules("s1")
    expect(listed[0]).toMatchObject({
      id: "rec", timezone: "America/Argentina/Buenos_Aires", triggerKind: "every", triggerDetail: "3600s", endsAt: 9_000_000,
    })
    expect(listed[1]).toMatchObject({
      id: "evt", triggerKind: "event", triggerDetail: "web:ping",
    })
    expect(listed[1]?.nextRunAt).toBeUndefined()

    const futureEndDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16)
    await backend.createSchedule({
      sessionID: "s1", prompt: "Hourly", every: "1 hour", timezone: "+02:00",
      endDate: futureEndDate,
    })
    const everyCall = calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    ).at(-1)
    expect(everyCall?.body).toEqual({
      name: "Hourly",
      sessionId: "s1",
      trigger: { type: "every", seconds: 3600 },
      action: { type: "prompt", prompt: "Hourly" },
      tz: "+02:00",
      expires: new Date(Date.parse(futureEndDate)).toISOString(),
    })

    await backend.createSchedule({
      sessionID: "s1", prompt: "Weekday", cron: "0 9 * * 1-5", timezone: "UTC",
    })
    expect(calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    ).at(-1)?.body).toMatchObject({
      trigger: { type: "cron", expr: "0 9 * * 1-5" },
      tz: "UTC",
    })

    // DST-aware IANA names are forwarded verbatim; the host resolves them.
    await backend.createSchedule({
      sessionID: "s1", prompt: "Vienna weekday", cron: "0 9 * * 1-5", timezone: "Europe/Vienna",
    })
    expect(calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    ).at(-1)?.body).toMatchObject({
      trigger: { type: "cron", expr: "0 9 * * 1-5" },
      tz: "Europe/Vienna",
    })

    await backend.createSchedule({
      sessionID: "s1", prompt: "On ping", event: { server: "filesystem", event: "file-changed" },
    })
    expect(calls.filter(
      (call) => call.method === "POST" && call.url.endsWith("/api/automations"),
    ).at(-1)?.body).toMatchObject({
      trigger: { type: "event", server: "filesystem", event: "file-changed" },
    })
  })

  it("maps only the tagged disabled-automations 403 to unsupported", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ _tag: "AutomationsDisabled", message: "automations are disabled" }, 403),
    )
    const error = await rejectsWith(backend.listSchedules("s1"), "unsupported")
    expect(error.message).toBe("Hans automations are disabled")
    await rejectsWith(
      backend.createSchedule({ sessionID: "s1", prompt: "x", ends: { after: "1 hour" } }),
      "unsupported",
    )

    // Any other 403 stays an authentication/authorization failure instead of
    // being mislabelled as a disabled feature.
    const { backend: forbidden } = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    await rejectsWith(forbidden.listSchedules("s1"), "unavailable")
  })

  it("keeps concurrent automation listings per principal", async () => {
    const seen: string[] = []
    const { backend } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/automations")) {
        const who = currentHansUser() ?? ""
        seen.push(who)
        return new Promise<Response>((resolve) =>
          setTimeout(() => resolve(jsonResponse({ data: [] })), 20),
        )
      }
      return jsonResponse({}, 404)
    })
    // Overlap both reads: a single in-flight promise would hand bob alice's
    // owner-scoped automation list.
    await Promise.all([
      runWithHansUser("alice", () => backend.listSchedules("s1")),
      runWithHansUser("bob", () => backend.listSchedules("s1")),
    ])
    expect(seen.sort()).toEqual(["alice", "bob"])
  })
})
