import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import { waitFor } from "./live-helpers"
import {
  SESSION_ROW,
  controlledSse,
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

const AUTOMATION = {
  id: "aut-1",
  sessionId: "s1",
  name: "Check inbox",
  trigger: { type: "at", at: "2026-12-15T10:00:00.000Z" },
  action: { type: "prompt", prompt: "Check inbox" },
  status: "active",
  createdAt: 1_000,
  updatedAt: 2_000,
}

describe("Hans session agent tracking and context probe", () => {
  it("tracks the created session agent and gates mid-session switches", async () => {
    let nextMessageID = 10
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "POST" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ id: "s1", title: "Created", created_at: 1, updated_at: 2 }, 201)
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        const id = nextMessageID++
        return sseResponse([
          { type: "user", message: { id, role: "user", content: "hi" } },
          { type: "done" },
        ])
      }
      return jsonResponse({})
    })
    await backend.createSession({ title: "Created", directory: "/", agent: "build" })
    const messagesBefore = calls.filter((call) => call.url.endsWith("/messages")).length
    const switchError = await rejectsWith(
      backend.prompt("s1", { text: "hi", agent: "plan" }),
      "unsupported",
    )
    expect(switchError.message).toContain("cannot switch the agent mid-session")
    expect(switchError.message).toContain("hans#53")
    expect(calls.filter((call) => call.url.endsWith("/messages")).length).toBe(
      messagesBefore,
    )

    expect(await backend.prompt("s1", { text: "hi", agent: "build" })).toEqual({
      messageID: "10",
    })
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "first turn to finish",
    )
    expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "11" })
  })

  it("reads context from its endpoint and probes the session once for agent tracking", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions/s1/context")) {
        return jsonResponse({ sessionId: "s1", usage: null, streaming: false })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      if (call.url.includes("/api/sessions/s1")) {
        return jsonResponse({ ...SESSION_ROW, messages: [] })
      }
      return jsonResponse({}, 404)
    })
    expect(await backend.sessionContext("s1")).toEqual({ usage: null, streaming: false })
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET http://hans.internal:8787/api/sessions/s1/context",
      "GET http://hans.internal:8787/api/sessions/s1",
    ])
    await rejectsWith(backend.sessionContext("gone"), "not_found")
    const before = calls.length
    expect(await backend.sessionContext("s1")).toEqual({ usage: null, streaming: false })
    expect(calls.slice(before).map((call) => `${call.method} ${call.url}`)).toEqual([
      "GET http://hans.internal:8787/api/sessions/s1/context",
    ])
    const switched = await rejectsWith(backend.prompt("s1", { text: "hi", agent: "plan" }), "unsupported")
    expect(switched.message).toContain("hans#53")
    expect(calls.every((call) => !call.url.endsWith("/messages"))).toBe(true)
  })
})

describe("Hans schedules filtering and coalescing", () => {
  it("matches action.to.session links and returns the requested sessionID", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        data: [
          {
            id: "only-target",
            name: "Target only",
            action: {
              type: "prompt",
              prompt: "Check",
              to: { session: "s1" },
            },
            status: "active",
            createdAt: 1,
            updatedAt: 2,
          },
          {
            ...AUTOMATION,
            id: "mixed",
            sessionId: "other",
            action: {
              type: "prompt",
              prompt: "Check",
              to: { session: "s1" },
            },
          },
          {
            ...AUTOMATION,
            id: "elsewhere",
            sessionId: "s2",
            action: { type: "prompt", prompt: "Check", to: { session: "s2" } },
          },
        ],
      }),
    )
    const schedules = await backend.listSchedules("s1")
    expect(schedules.map((schedule) => schedule.id)).toEqual(["only-target", "mixed"])
    expect(schedules.every((schedule) => schedule.sessionID === "s1")).toBe(true)
  })

  it("coalesces concurrent automation list reads until settled", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let fetches = 0
    const { backend } = hansBackend(async (call) => {
      if (call.method === "GET" && call.url.endsWith("/api/automations")) {
        fetches += 1
        await gate
        return jsonResponse({
          data: [
            { ...AUTOMATION, id: "one", sessionId: "s1" },
            { ...AUTOMATION, id: "two", sessionId: "s2" },
          ],
        })
      }
      return jsonResponse({})
    })
    const first = backend.listSchedules("s1")
    const second = backend.listSchedules("s2")
    await waitUntil(() => fetches === 1, "automation fetch to start")
    release()
    const [one, two] = await Promise.all([first, second])
    expect(fetches).toBe(1)
    expect(one.map((schedule) => schedule.id)).toEqual(["one"])
    expect(two.map((schedule) => schedule.id)).toEqual(["two"])
    await backend.listSchedules("s1")
    expect(fetches).toBe(2)
  })
})

describe("Hans terminal and interrupt behavior", () => {
  it("rejects an empty or pre-acceptance error stream as unavailable", async () => {
    const empty = hansBackend(() => sseResponse([]))
    const emptyError = await rejectsWith(
      empty.backend.prompt("s1", { text: "hi" }),
      "unavailable",
    )
    expect(emptyError.message).toContain("ended before acceptance")
    const frameError = hansBackend(() =>
      sseResponse([{ type: "error", message: "boom" }]),
    )
    const preError = await rejectsWith(
      frameError.backend.prompt("s1", { text: "hi" }),
      "unavailable",
    )
    expect(preError.message).toContain("boom")
  })

  it("emits executionFailed before rejecting a started-unaccepted finish", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        {
          type: "assistant",
          message: { id: 7, role: "assistant", content: "partial" },
        },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      const error = await rejectsWith(backend.prompt("s1", { text: "hi" }), "unavailable")
      expect(error.message).toContain("ended before acceptance")
      const types = watcher.events.map((event) => event.type)
      expect(types.filter((type) => type === "session.execution.failed")).toHaveLength(1)
      expect(types).toContain("session.execution.started")
      expect(types).toContain("session.text.delta")
      expect(types).not.toContain("session.message.completed")
      expect(types).not.toContain("session.execution.succeeded")
      const failed = watcher.events.find(
        (event) => event.type === "session.execution.failed",
      )
      expect(String(failed?.data.message)).toContain("ended before acceptance")
    } finally {
      watcher.stop()
    }
  })

  it("emits executionFailed before rejecting a started-unaccepted transport failure", async () => {
    const controlled = controlledSse()
    const { backend } = hansBackend((call) =>
      call.url.endsWith("/messages") ? controlled.response : jsonResponse({}),
    )
    const watcher = watchEvents(backend)
    try {
      const prompt = backend.prompt("s1", { text: "hi" })
      controlled.push({
        type: "assistant",
        message: { id: 8, role: "assistant", content: "partial" },
      })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.text.delta"),
        "assistant delta",
      )
      controlled.fail(new Error("socket dropped"))
      const error = await rejectsWith(prompt, "unavailable")
      expect(error.message).toContain("stream failed")
      const types = watcher.events.map((event) => event.type)
      expect(types.filter((type) => type === "session.execution.failed")).toHaveLength(1)
      expect(types).not.toContain("session.execution.succeeded")
    } finally {
      watcher.stop()
    }
  })

  it("marks interrupted before the POST so a racing done yields interrupted", async () => {
    const controlled = controlledSse()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let interruptStarted = false
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/interrupt")) {
        interruptStarted = true
        return gate.then(() => jsonResponse({ interrupted: true }))
      }
      if (call.url.endsWith("/messages")) return controlled.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      controlled.push({ type: "user", message: { id: 30, role: "user", content: "run" } })
      expect(await backend.prompt("s1", { text: "run" })).toEqual({ messageID: "30" })
      const interrupt = backend.interrupt("s1")
      await waitUntil(() => interruptStarted, "interrupt request to start")
      controlled.push({ type: "done" })
      controlled.close()
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.interrupted"),
        "interrupted event",
      )
      const types = watcher.events.map((event) => event.type)
      expect(types.filter((type) => type === "session.interrupted")).toHaveLength(1)
      expect(types).not.toContain("session.execution.succeeded")
      release()
      await interrupt
    } finally {
      watcher.stop()
    }
  })

  it("clears the local interrupt mark when the interrupt POST fails", async () => {
    const controlled = controlledSse()
    let attempts = 0
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/interrupt")) {
        attempts += 1
        return jsonResponse({ message: "down" }, 503)
      }
      if (call.url.endsWith("/messages")) return controlled.response
      return jsonResponse({})
    })
    const watcher = watchEvents(backend)
    try {
      controlled.push({ type: "user", message: { id: 40, role: "user", content: "run" } })
      expect(await backend.prompt("s1", { text: "run" })).toEqual({ messageID: "40" })
      await rejectsWith(backend.interrupt("s1"), "unavailable")
      expect(attempts).toBe(1)
      controlled.push({ type: "done" })
      controlled.close()
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "succeeded after rollback",
      )
      const types = watcher.events.map((event) => event.type)
      expect(types).not.toContain("session.interrupted")
      expect(types).toContain("session.execution.succeeded")
    } finally {
      watcher.stop()
    }
  })

  it("treats prompt variants as unsupported and model mismatch as invalid", async () => {
    const { backend } = hansBackend((call) =>
      call.url.endsWith("/api/models")
        ? jsonResponse({ data: [{ id: "fake-model" }], default: "fake-model" })
        : sseResponse([]),
    )
    const variant = await rejectsWith(
      backend.prompt("s1", { text: "x", variant: "high" }),
      "unsupported",
    )
    expect(variant.message).toContain("hans#53")
    const modelRefVariant = await rejectsWith(
      backend.prompt("s1", {
        text: "x",
        modelRef: { providerID: "hans", modelID: "fake-model", variant: "high" },
      }),
      "unsupported",
    )
    expect(modelRefVariant.message).toContain("hans#53")
    const mismatch = await rejectsWith(
      backend.prompt("s1", { text: "x", model: "other" }),
      "invalid",
    )
    expect(mismatch.message).toContain("other")
  })

  it("redacts JSON-escaped passwords in live and transcript tool arguments", async () => {
    const password = `pa"ss\\w${String.fromCharCode(1)}rd`
    const escaped = JSON.stringify(password).slice(1, -1)
    expect(escaped).not.toBe(password)
    const args = { cmd: `echo ${password}`, raw: password }
    const live = hansBackend(
      () => sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        { type: "tool_call", id: "c1", name: "bash", arguments: args },
        { type: "tool_result", id: "c1", name: "bash", ok: true, output: `out ${password}` },
        { type: "done" },
      ]),
      { password },
    )
    const watcher = watchEvents(live.backend)
    try {
      expect(await live.backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "escaped live turn",
      )
      const parts = watcher.events.flatMap((event) =>
        event.type === "session.tool.updated" ? [event.data.part as ToolPart] : [],
      )
      for (const part of parts) {
        expect(part.input ?? "").not.toContain(password)
        expect(part.input ?? "").not.toContain(escaped)
      }
      const result = parts.find((part) => part.status === "success")
      expect(result?.input).toContain("[redacted]")
      expect(result?.output).toContain("[redacted]")
      expect(result?.output).not.toContain(password)
    } finally {
      watcher.stop()
    }
    const transcript = hansBackend(
      () => jsonResponse({
        ...SESSION_ROW,
        messages: [
          { id: 1, role: "user", content: "hi" },
          { id: 2, role: "assistant", content: "", tool_calls: [
            { id: "c1", name: "bash", arguments: args },
          ] },
          { id: 3, role: "tool", tool_call_id: "c1", name: "bash", content: `out ${password}` },
        ],
      }),
      { password },
    )
    const messages = await transcript.backend.listMessages("s1")
    const tool = messages[1]?.parts.find((part): part is ToolPart => part.type === "tool")
    expect(tool?.input).toContain("[redacted]")
    expect(tool?.input).not.toContain(password)
    expect(tool?.input).not.toContain(escaped)
    expect(tool?.output).toContain("[redacted]")
    expect(tool?.output).not.toContain(password)
    const echoed = hansBackend(
      () => jsonResponse({ data: [{ ...SESSION_ROW, title: JSON.stringify({ password }) }] }),
      { password },
    )
    const sessions = await echoed.backend.listSessions()
    expect(sessions[0]?.title).toContain("[redacted]")
    expect(sessions[0]?.title).not.toContain(escaped)
  })
})
