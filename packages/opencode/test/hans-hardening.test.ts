import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  MAX_JSON_RESPONSE_BYTES,
  readHansSse,
} from "../src/hans-client"
import {
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  MAX_SSE_FRAME_BYTES,
} from "../src/hans-sse"
import { waitFor } from "./live-helpers"
import {
  AUTH_HEADER,
  SESSION_ROW,
  controlledSse,
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

describe("Hans client deadlines and size caps", () => {
  it("uses 30 s request and 300 s stream idle defaults", () => {
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000)
    expect(DEFAULT_STREAM_IDLE_TIMEOUT_MS).toBe(300_000)
    expect(MAX_SSE_FRAME_BYTES).toBe(16 * 1024 * 1024)
    expect(MAX_JSON_RESPONSE_BYTES).toBe(32 * 1024 * 1024)
  })

  it("times out non-stream request bodies and maps timeout failures", async () => {
    const hanging = new Response(
      new ReadableStream({
        start() {
          // Never sends a chunk; only the request deadline ends this read.
        },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )
    const bodyTimeout = hansBackend(() => hanging, { requestTimeoutMs: 25 })
    const bodyError = await rejectsWith(bodyTimeout.backend.listSessions(), "unavailable")
    expect(bodyError.message).toBe("Hans backend timed out")

    const fetchTimeout = hansBackend(
      () => {
        throw Object.assign(new Error("slow"), { name: "TimeoutError" })
      },
      { requestTimeoutMs: 25 },
    )
    const fetchError = await rejectsWith(fetchTimeout.backend.listSessions(), "unavailable")
    expect(fetchError.message).toBe("Hans backend timed out")
  })

  it("times out while waiting for turn-stream headers and aborts the controller", async () => {
    let aborted = false
    const { backend, calls } = hansBackend(
      (call) => {
        call.signal?.addEventListener("abort", () => {
          aborted = true
        })
        return new Promise<Response>(() => {})
      },
      { streamIdleTimeoutMs: 25 },
    )
    const error = await rejectsWith(backend.prompt("s1", { text: "hi" }), "unavailable")
    expect(error.message).toBe("Hans backend timed out")
    expect(aborted).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it("aborts an idle turn stream, fails the run and clears activeRuns", async () => {
    const controlled = controlledSse()
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/messages")) return controlled.response
        if (call.url.endsWith("/api/sessions")) {
          return jsonResponse({ data: [SESSION_ROW] })
        }
        return jsonResponse({})
      },
      { streamIdleTimeoutMs: 30 },
    )
    const watcher = watchEvents(backend)
    try {
      controlled.push({ type: "user", message: { id: 1, role: "user", content: "hi" } })
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.failed"),
        "idle timeout failure",
      )
      const failed = watcher.events.find(
        (event) => event.type === "session.execution.failed",
      )
      expect(failed?.data.message).toBe("Hans backend timed out")
      const types = watcher.events.map((event) => event.type)
      expect(types).not.toContain("session.execution.succeeded")
      const post = calls.find((call) => call.url.endsWith("/messages"))
      expect(post?.signal?.aborted).toBe(true)
      await waitUntil(
        async () => (await backend.sessionContext("s1")).streaming === false,
        "active run to clear",
      )
    } finally {
      watcher.stop()
    }
  })

  it("resets the SSE idle deadline on every chunk and frame", async () => {
    const controlled = controlledSse()
    const seen: string[] = []
    const reading = readHansSse(
      controlled.response,
      (frame) => {
        seen.push(String(frame.type))
        return frame.type === "done" ? false : true
      },
      { idleTimeoutMs: 45 },
    )
    controlled.push({ type: "step" })
    await new Promise((resolve) => setTimeout(resolve, 25))
    controlled.push({ type: "step" })
    await new Promise((resolve) => setTimeout(resolve, 25))
    controlled.push({ type: "done" })
    await reading
    expect(seen).toEqual(["step", "step", "done"])
  })

  it("rejects oversized SSE frames, JSON bodies and error bodies", async () => {
    const oversizedFrame = "x".repeat(MAX_SSE_FRAME_BYTES + 1)
    const frameError = await rejectsWith(
      readHansSse(new Response(oversizedFrame), () => undefined),
      "unavailable",
    )
    expect(frameError.message).toMatch(/oversized/i)

    const oversizedJson = "x".repeat(MAX_JSON_RESPONSE_BYTES + 1)
    const jsonBackend = hansBackend(
      () => new Response(oversizedJson, { status: 200 }),
      { requestTimeoutMs: 5_000 },
    )
    const jsonError = await rejectsWith(jsonBackend.backend.listSessions(), "unavailable")
    expect(jsonError.message).toMatch(/oversized/i)

    const errorBackend = hansBackend(
      () => new Response(oversizedJson, { status: 400 }),
      { requestTimeoutMs: 5_000 },
    )
    const errorBody = await rejectsWith(
      errorBackend.backend.createSession({ title: "x", directory: "/" }),
      "unavailable",
    )
    expect(errorBody.message).toMatch(/oversized/i)
  })
})

describe("Hans sanitization everywhere", () => {
  it("redacts an echoed Basic header, base64 token and password in HTTP errors", async () => {
    const token = btoa("svc:s3cret-pw")
    expect(AUTH_HEADER).toContain(token)
    const { backend } = hansBackend(() =>
      jsonResponse({ message: `echo ${AUTH_HEADER} and ${token} and s3cret-pw` }, 400),
    )
    const error = await rejectsWith(
      backend.createSession({ title: "x", directory: "/" }),
      "invalid",
    )
    expect(error.message).toContain("[redacted]")
    expect(error.message).not.toContain("s3cret-pw")
    expect(error.message).not.toContain(token)
    expect(error.message).not.toContain("Basic")
  })

  it("redacts whitespace-collapsed password echoes", async () => {
    const cases: Array<[string, string]> = [
      ["s3cret pw", "s3cret  pw"],
      ["s3cret  pw", "s3cret pw"],
    ]
    for (const [password, echoed] of cases) {
      const { backend } = hansBackend(
        () => jsonResponse({ message: `echo ${echoed}` }, 400),
        { password },
      )
      const error = await rejectsWith(backend.listSessions(), "invalid")
      expect(error.message).toContain("[redacted]")
      expect(error.message).not.toContain(echoed)
      expect(error.message).not.toContain(password)
    }
  })

  it("redacts tool results, nested subagent frames and transcript rows", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        {
          type: "tool_call",
          id: "c1",
          name: "bash",
          arguments: { cmd: "echo s3cret-pw" },
        },
        { type: "tool_result", id: "c1", name: "bash", ok: true, output: "out s3cret-pw" },
        {
          type: "subagent",
          action: "step",
          sessionId: "child",
          nested: { token: "s3cret-pw", list: ["s3cret-pw"] },
        },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "prompt turn",
      )
      const parts = watcher.events.flatMap((event) =>
        event.type === "session.tool.updated" ? [event.data.part as ToolPart] : [],
      )
      const result = parts.find((part) => part.status === "success")
      expect(result?.output).toContain("[redacted]")
      expect(result?.output).not.toContain("s3cret-pw")
      for (const part of parts) {
        expect(part.input ?? "").not.toContain("s3cret-pw")
      }
      const subagent = watcher.events.find((event) => event.type === "session.subagent")
      const subJson = JSON.stringify(subagent?.data)
      expect(subJson).toContain("[redacted]")
      expect(subJson).not.toContain("s3cret-pw")
    } finally {
      watcher.stop()
    }

    const transcript = hansBackend(() =>
      jsonResponse({
        ...SESSION_ROW,
        messages: [
          { id: 1, role: "user", content: "my s3cret-pw" },
          {
            id: 2,
            role: "assistant",
            content: "reply s3cret-pw",
            tool_calls: [{ id: "c1", name: "bash", arguments: { cmd: "s3cret-pw" } }],
          },
          {
            id: 3,
            role: "tool",
            tool_call_id: "c1",
            name: "bash",
            content: "Error: s3cret-pw",
          },
        ],
      }),
    )
    const messages = await transcript.backend.listMessages("s1")
    const json = JSON.stringify(messages)
    expect(json).toContain("[redacted]")
    expect(json).not.toContain("s3cret-pw")
  })

  it("redacts session titles and schedule fields", async () => {
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [{ ...SESSION_ROW, title: "Chat s3cret-pw" }] })
      }
      return jsonResponse({
        data: [
          {
            id: "aut-1",
            sessionId: "s1",
            name: "Job s3cret-pw",
            action: { type: "prompt", prompt: "Run s3cret-pw" },
            status: "active",
            lastOutcome: "error",
            lastOutput: "failed s3cret-pw",
            createdAt: 1,
            updatedAt: 2,
          },
        ],
      })
    })
    const sessions = await backend.listSessions()
    expect(sessions[0]?.title).toBe("Chat [redacted]")
    const schedules = await backend.listSchedules("s1")
    expect(schedules[0]?.title).toBe("Job [redacted]")
    expect(schedules[0]?.prompt).toBe("Run [redacted]")
    expect(schedules[0]?.lastError).toBe("failed [redacted]")
  })

  it("redacts injected version, agent, session and schedule ids", async () => {
    const automation = {
      id: "aut-s3cret-pw", sessionId: "sess-s3cret-pw", name: "Job",
      action: { type: "prompt", prompt: "Run" }, status: "active",
      createdAt: 1, updatedAt: 2,
    }
    const session = { ...SESSION_ROW, id: "sess-s3cret-pw", parentId: "parent-s3cret-pw" }
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/api/health")) return jsonResponse({ version: "hans-s3cret-pw" })
      if (call.url.endsWith("/api/agents")) {
        return jsonResponse({ data: [{ id: "agent-s3cret-pw", description: "s3cret-pw" }] })
      }
      if (call.url.endsWith("/api/automations")) return jsonResponse({ data: [automation] })
      return jsonResponse({ data: [session] })
    })
    const info = await backend.info()
    const agents = await backend.listAgents()
    const sessions = await backend.listSessions()
    const schedules = await backend.listSchedules("sess-s3cret-pw")
    expect(info.version).toBe("hans-[redacted]")
    expect(agents[0]).toMatchObject({ id: "agent-[redacted]", name: "agent-[redacted]" })
    expect(sessions[0]).toMatchObject({ id: "sess-[redacted]", parentID: "parent-[redacted]" })
    expect(schedules[0]).toMatchObject({ id: "aut-[redacted]", sessionID: "sess-[redacted]" })
    const json = JSON.stringify({ info, agents, sessions, schedules })
    expect(json).toContain("[redacted]")
    expect(json).not.toContain("s3cret-pw")
  })

  it("redacts live event ids and part ids built from turn frames", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: "user-s3cret-pw", role: "user", content: "hi" } },
        { type: "assistant", message: {
          id: "msg-s3cret-pw", role: "assistant", content: "hello",
          tool_calls: [{ id: "call-s3cret-pw", name: "bash", arguments: { cmd: "x" } }],
        } },
        { type: "tool_result", id: "call-s3cret-pw", name: "bash", ok: true, output: "ok" },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "user-[redacted]" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "redacted live turn",
      )
      const json = JSON.stringify(watcher.events)
      expect(json).toContain("[redacted]")
      expect(json).not.toContain("s3cret-pw")
    } finally {
      watcher.stop()
    }
  })

  it("redacts transcript message, tool and nearby id fields", async () => {
    const transcript = hansBackend(() =>
      jsonResponse({
        ...SESSION_ROW,
        messages: [
          { id: "msg-s3cret-pw", role: "user", content: "hi" },
          { id: "asst-s3cret-pw", role: "assistant", content: "reply", tool_calls: [
            { id: "call-s3cret-pw", name: "bash", arguments: { cmd: "x" } },
          ] },
          { id: "tool-s3cret-pw", role: "tool", tool_call_id: "call-s3cret-pw",
            name: "bash", content: "ok" },
        ],
      }),
    )
    const messages = await transcript.backend.listMessages("s1")
    const tool = messages[1]?.parts.find((part): part is ToolPart => part.type === "tool")
    expect(tool).toMatchObject({ id: "call-[redacted]", callID: "call-[redacted]", status: "success" })
    const json = JSON.stringify(messages)
    expect(json).toContain("[redacted]")
    expect(json).not.toContain("s3cret-pw")
  })
})
