import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import { BackendError } from "../src/errors"
import { SUBSCRIBER_BUFFER_LIMIT } from "../src/events"
import { waitFor } from "./live-helpers"
import {
  SESSION_ROW,
  controlledSse,
  hansBackend,
  jsonResponse,
  sseResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

async function rejection(promise: Promise<unknown>): Promise<BackendError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(BackendError)
    return error as BackendError
  }
  throw new Error("expected promise to reject")
}

describe("HansBackend prompt turns", () => {
  it("streams translated events for a prompt turn", async () => {
    const { backend, calls } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 10, role: "user", content: "hello" } },
        {
          type: "assistant",
          message: {
            id: 11,
            role: "assistant",
            content: "Hi",
            tool_calls: [{ id: "c1", name: "bash", arguments: { cmd: "echo" } }],
          },
        },
        { type: "tool_call", id: "c1", name: "bash", arguments: { cmd: "echo" } },
        { type: "tool_result", id: "c1", name: "bash", ok: true, output: "echoed" },
        { type: "subagent", action: "step", sessionId: "child", agent: "x", description: "d" },
        { type: "ui", message: { id: 12, role: "ui", content: "[]" } },
        { type: "done", steps: 2 },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      const result = await backend.prompt("s1", { text: "  hello  " })
      expect(result).toEqual({ messageID: "10" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "execution succeeded",
      )
      const post = calls.find((call) => call.method === "POST")
      expect(post?.url).toBe("http://hans.internal:8787/api/sessions/s1/messages")
      expect(post?.body).toEqual({ content: "hello" })
      const types = watcher.events.map((event) => event.type)
      expect(types[0]).toBe("session.execution.started")
      expect(types).toContain("session.text.delta")
      expect(types).toContain("session.tool.updated")
      expect(types).toContain("session.subagent")
      expect(types).toContain("session.message.completed")
      expect(types.at(-1)).toBe("session.execution.succeeded")
      const delta = watcher.events.find((event) => event.type === "session.text.delta")
      expect(delta?.data).toMatchObject({ sessionID: "s1", messageID: "11", delta: "Hi" })
      const resultEvent = watcher.events.find(
        (event) => event.type === "session.tool.updated" && (event.data.part as ToolPart).status === "success",
      )
      expect(resultEvent?.data.part).toMatchObject({
        callID: "c1",
        name: "bash",
        status: "success",
        output: "echoed",
        endedAt: 1_000,
      })
    } finally {
      watcher.stop()
    }
  })

  it("emits executionFailed and no success when the stream reports an error", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 20, role: "user", content: "hello" } },
        { type: "assistant", message: { id: 21, role: "assistant", content: "partial" } },
        { type: "error", message: "provider exploded s3cret-pw" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hello" })).toEqual({ messageID: "20" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.failed"),
        "execution failed",
      )
      const types = watcher.events.map((event) => event.type)
      expect(types).not.toContain("session.execution.succeeded")
      expect(types).not.toContain("session.message.completed")
      const failed = watcher.events.find(
        (event) => event.type === "session.execution.failed",
      )
      expect(failed?.data).toMatchObject({ sessionID: "s1", retryable: false })
      expect(String(failed?.data.message)).toContain("[redacted]")
      expect(String(failed?.data.message)).not.toContain("s3cret-pw")
    } finally {
      watcher.stop()
    }
  })

  it("rejects model mismatch, variants and concurrent runs; queue starts when idle", async () => {
    const { backend, calls } = hansBackend(
      (call) =>
        call.url.endsWith("/api/models")
          ? jsonResponse({ data: [{ id: "fake-model" }], default: "fake-model" })
          : sseResponse([]),
      { model: "fake-model" },
    )
    // The BFF defaults delivery to "queue": with no active run that is an
    // immediate prompt, not a rejection (Hans #57 covers queueing behind a run).
    const queued = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 7, role: "user", content: "x" } },
        { type: "done" },
      ]),
    )
    expect(
      await queued.backend.prompt("s1", { text: "x", delivery: "queue" }),
    ).toEqual({ messageID: "7" })
    expect(queued.calls).toHaveLength(1)
    expect((await rejection(backend.prompt("s1", { text: "x", model: "other" }))).code).toBe(
      "invalid",
    )
    expect((await rejection(backend.prompt("s1", { text: "x", variant: "high" }))).code).toBe(
      "unsupported",
    )
    expect(calls.some((call) => call.url.endsWith("/messages"))).toBe(false)

    const noModel = hansBackend(
      (call) =>
        call.url.endsWith("/api/models")
          ? jsonResponse({ data: [], default: null })
          : sseResponse([]),
      { model: undefined },
    )
    expect((await rejection(noModel.backend.prompt("s1", { text: "x", model: "m" }))).code).toBe(
      "invalid",
    )

    const controlled = controlledSse()
    const running = hansBackend((call) => {
      if (call.url.endsWith("/messages")) {
        const body = call.body as Record<string, unknown> | undefined
        if (body?.delivery === "queue") {
          return jsonResponse({ id: "que_7", status: "queued", position: 1 }, 202)
        }
        return controlled.response
      }
      if (call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      return jsonResponse({})
    })
    controlled.push({ type: "user", message: { id: 1, role: "user", content: "first" } })
    expect(await running.backend.prompt("s1", { text: "first" })).toEqual({ messageID: "1" })
    const second = await rejection(running.backend.prompt("s1", { text: "second" }))
    expect(second.code).toBe("conflict")
    const queuedSecond = await running.backend.prompt("s1", {
      text: "second",
      delivery: "queue",
    })
    expect(queuedSecond).toEqual({ messageID: "que_7", queued: true })
    expect(
      running.calls.filter((call) => call.url.endsWith("/messages")).at(-1)?.body,
    ).toEqual({ content: "second", delivery: "queue" })
    controlled.push({ type: "done" })
    controlled.close()
    await waitUntil(
      async () => (await running.backend.sessionContext("s1")).streaming === false,
      "run to finish",
    )
  })

  it("interrupts an active run with one interrupted event", async () => {
    const controlled = controlledSse()
    const { backend, calls } = hansBackend((call) => {
      if (call.url.includes("/api/events")) return jsonResponse({})
      if (call.url.endsWith("/interrupt")) return jsonResponse({ interrupted: true })
      if (call.url.endsWith("/s1")) return jsonResponse({ ...SESSION_ROW, messages: [] })
      return controlled.response
    })
    const watcher = watchEvents(backend)
    try {
      controlled.push({ type: "user", message: { id: 30, role: "user", content: "run" } })
      expect(await backend.prompt("s1", { text: "run" })).toEqual({ messageID: "30" })
      await backend.interrupt("s1")
      const interruptCall = calls.find((call) => call.url.endsWith("/interrupt"))
      expect(interruptCall?.method).toBe("POST")
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.interrupted"),
        "interrupted event",
      )
      const types = watcher.events.map((event) => event.type)
      expect(types.filter((type) => type === "session.interrupted")).toHaveLength(1)
      expect(types).not.toContain("session.execution.succeeded")
      expect(types).not.toContain("session.execution.failed")
    } finally {
      watcher.stop()
      backend.dispose()
    }
  })

  it("routes slash commands and escapes double slashes", async () => {
    const slash = hansBackend((call) => {
      if (call.url.endsWith("/command")) {
        return sseResponse([
          { type: "note", message: { id: 77, role: "note", content: "done" } },
          { type: "done" },
        ])
      }
      if (call.url.endsWith("/messages")) {
        return sseResponse([
          { type: "user", message: { id: 80, role: "user", content: "/literal" } },
          { type: "done" },
        ])
      }
      if (call.url.endsWith("/s1")) {
        return jsonResponse({ ...SESSION_ROW, messages: [] })
      }
      if (call.url.endsWith("/api/sessions")) {
        return jsonResponse({ data: [SESSION_ROW] })
      }
      return jsonResponse({})
    })
    expect(await slash.backend.prompt("s1", { text: "  /GOAL   ship it  " })).toEqual({
      messageID: "77",
    })
    expect(slash.calls[0]?.url).toBe("http://hans.internal:8787/api/sessions/s1/command")
    expect(slash.calls[0]?.body).toEqual({ command: "goal", arguments: "ship it" })
    const { backend } = slash
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "slash turn to finish",
    )

    const escaped = slash.backend.prompt("s1", { text: "//literal" })
    expect(await escaped).toEqual({ messageID: "80" })
    const escapedCall = slash.calls.at(-1)
    expect(escapedCall?.url).toBe("http://hans.internal:8787/api/sessions/s1/messages")
    expect(escapedCall?.body).toEqual({ content: "/literal" })
  })

  it("resolves a slash command without a note via the stored command row", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/command")) return sseResponse([{ type: "done" }])
      if (call.method === "GET" && call.url.endsWith("/s1")) {
        return jsonResponse({
          ...SESSION_ROW,
          messages: [
            { id: 5, role: "command", content: "/status" },
            { id: 6, role: "user", content: "hi" },
          ],
        })
      }
      return jsonResponse({})
    })
    expect(await backend.prompt("s1", { text: "/status" })).toEqual({ messageID: "5" })
    expect(calls.some((call) => call.method === "GET")).toBe(true)
  })

  it("drains a >256-frame coalesced turn burst without sealing the watcher", async () => {
    const deltas = Array.from({ length: 300 }, () => ({
      type: "text_delta",
      sessionId: "s1",
      messageId: 2,
      delta: "x",
    }))
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        ...deltas,
        { type: "assistant", message: { id: 2, role: "assistant", content: "x".repeat(300) } },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitUntil(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "burst turn succeeded",
      )
      const textDeltas = watcher.events.filter(
        (event) => event.type === "session.text.delta",
      )
      // The sanitizer's streaming holdback merges the tail into the flush
      // event, so delta events are slightly fewer than frames — but every
      // character arrives and the watcher was never sealed (succeeded came
      // through), which is what the turn-path yield guarantees.
      expect(textDeltas.length).toBeGreaterThan(SUBSCRIBER_BUFFER_LIMIT)
      expect(textDeltas.map((event) => event.data.delta).join("")).toBe("x".repeat(300))
    } finally {
      watcher.stop()
    }
  })
})
