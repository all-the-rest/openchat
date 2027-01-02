import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import { waitFor } from "./hans-helpers"
import {
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
  waitUntil,
  watchEvents,
} from "./hans-helpers"

describe("Hans phase-2 models and streaming", () => {
  it("maps the model catalogue, refreshes on listModels and validates prompts", async () => {
    let catalogueReads = 0
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/api/models")) {
          catalogueReads += 1
          if (catalogueReads === 1) {
            return jsonResponse({
              data: [
                {
                  id: "m1",
                  label: "Model One",
                  providerId: "p1",
                  providerName: "openai",
                  configured: false,
                  default: false,
                  contextLimit: 128000,
                },
                {
                  id: "m2",
                  label: "",
                  providerId: "",
                  providerName: "",
                  configured: "false",
                  default: true,
                },
                { id: "", label: "broken" },
                "junk",
              ],
              default: "m2",
            })
          }
          return jsonResponse({
            data: [
              {
                id: "m3",
                label: "Model Three",
                providerId: "p3",
                providerName: "fake",
                default: true,
              },
            ],
            default: "m3",
          })
        }
        if (call.url.endsWith("/messages")) {
          return sseResponse([
            { type: "user", message: { id: 1, role: "user", content: "hi" } },
            { type: "done" },
          ])
        }
        if (call.url.endsWith("/api/sessions/s1/context")) {
          return jsonResponse({ usage: null })
        }
        if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
          return jsonResponse({ data: [{ id: "s1" }] })
        }
        return jsonResponse({}, 404)
      },
      { model: undefined },
    )

    const models = await backend.listModels()
    expect(models).toEqual([
      {
        id: "m1",
        name: "Model One",
        providerID: "p1",
        providerName: "openai",
        variants: [],
        contextLimit: 128000,
        capabilities: { tools: true, reasoning: true, image: false },
        status: "active",
        configured: false,
      },
      {
        id: "m2",
        name: "m2",
        providerID: "hans",
        providerName: "Hans",
        variants: [],
        contextLimit: 0,
        capabilities: { tools: true, reasoning: true, image: false },
        status: "active",
        default: true,
      },
    ])
    expect(await backend.hostDefaultModel()).toMatchObject({ id: "m3", default: true })
    expect(catalogueReads).toBe(2)

    const refreshed = await backend.listModels()
    expect(refreshed.map((model) => model.id)).toEqual(["m3"])
    expect(refreshed[0]?.default).toBe(true)
    expect(catalogueReads).toBe(3)

    const missing = await rejectsWith(
      backend.prompt("s1", { text: "hi", model: "nope" }),
      "invalid",
    )
    expect(missing.message).toContain("nope")
    // The miss triggered one forced refresh against the stale cached entry.
    expect(catalogueReads).toBe(4)

    expect(await backend.prompt("s1", { text: "hi", model: "m3" })).toEqual({
      messageID: "1",
    })
    const post = calls.find((call) => call.url.endsWith("/messages"))
    expect(post?.body).toEqual({ content: "hi", model: "m3" })
    await waitUntil(
      async () => (await backend.sessionContext("s1")).streaming === false,
      "catalogue turn to finish",
    )
  })

  it("falls back to HANS_MODEL only when the catalogue is empty", async () => {
    const empty = hansBackend(() => jsonResponse({ data: [], default: null }))
    const fallback = await empty.backend.listModels()
    expect(fallback).toHaveLength(1)
    expect(fallback[0]).toMatchObject({
      id: "fake-model",
      providerID: "hans",
      default: true,
    })
    expect(await empty.backend.hostDefaultModel()).toEqual(fallback[0])

    const unset = hansBackend(() => jsonResponse({ data: [] }), { model: undefined })
    expect(await unset.backend.listModels()).toEqual([])
    expect(await unset.backend.hostDefaultModel()).toBeNull()

    const {
      backend,
      calls,
    } = hansBackend((call) =>
      call.url.endsWith("/api/models")
        ? jsonResponse({ data: [], default: null })
        : sseResponse([
            { type: "user", message: { id: 1, role: "user", content: "x" } },
            { type: "done" },
          ]),
    )
    expect(await backend.prompt("s1", { text: "x", model: "fake-model" })).toEqual({
      messageID: "1",
    })
    expect(
      (await rejectsWith(backend.prompt("s1", { text: "x", model: "other" }), "invalid"))
        .message,
    ).toContain("other")
    expect(calls.some((call) => call.url.endsWith("/api/models"))).toBe(true)
  })

  it("translates provider deltas, accumulates tool args and suppresses duplicate final text", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 10, role: "user", content: "hi" } },
        {
          type: "text_delta",
          sessionId: "s1",
          messageId: 11,
          partId: "p0",
          ordinal: 0,
          delta: "Hel",
        },
        {
          type: "text_delta",
          sessionId: "s1",
          messageId: 11,
          partId: "p0",
          ordinal: 1,
          delta: "lo",
        },
        {
          type: "reasoning_delta",
          sessionId: "s1",
          messageId: 11,
          partId: "p0",
          ordinal: 0,
          delta: "thinking",
        },
        {
          type: "tool_args_delta",
          sessionId: "s1",
          messageId: 11,
          toolCallId: "c1",
          ordinal: 0,
          delta: '{"cmd":',
        },
        {
          type: "tool_args_delta",
          sessionId: "s1",
          messageId: 11,
          toolCallId: "c1",
          ordinal: 1,
          delta: '"ls"}',
        },
        {
          type: "tool_args_delta",
          sessionId: "s1",
          messageId: 11,
          toolCallId: "c2",
          ordinal: 0,
          delta: '{"path":"old"}',
        },
        {
          type: "assistant",
          message: {
            id: 11,
            role: "assistant",
            content: "Hello",
            tool_calls: [],
          },
        },
        { type: "tool_call", id: "c1", name: "bash" },
        {
          type: "tool_call",
          id: "c2",
          name: "read",
          arguments: { path: "new" },
        },
        { type: "tool_result", id: "c1", name: "bash", ok: true, output: "ok" },
        { type: "done", steps: 1 },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "10" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "delta turn succeeded",
      )
      const texts = watcher.events.filter((event) => event.type === "session.text.delta")
      expect(texts.map((event) => event.data.delta).join("")).toBe("Hello")
      expect(texts[0]?.data).toMatchObject({
        sessionID: "s1",
        messageID: "11",
        partID: "11_text_0",
      })
      const reasoning = watcher.events.find(
        (event) => event.type === "session.reasoning.delta",
      )
      expect(reasoning?.data).toMatchObject({
        sessionID: "s1",
        messageID: "11",
        partID: "11_reasoning_0",
        delta: "thinking",
      })
      const parts = watcher.events.flatMap((event) =>
        event.type === "session.tool.updated" ? [event.data.part as ToolPart] : [],
      )
      expect(
        parts.find((part) => part.callID === "c1" && part.status === "success"),
      ).toMatchObject({
        name: "bash",
        status: "success",
        input: '{"cmd":"ls"}',
        output: "ok",
      })
      const read = parts.find((part) => part.callID === "c2" && part.input === '{"path":"new"}')
      expect(read).toMatchObject({ name: "read", input: '{"path":"new"}' })
    } finally {
      watcher.stop()
    }
  })

  it("emits the whole assistant text when no deltas arrived and sanitizes deltas", async () => {
    const whole = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        { type: "assistant", message: { id: 2, role: "assistant", content: "Whole" } },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(whole.backend)
    try {
      expect(await whole.backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "whole turn succeeded",
      )
      const texts = watcher.events.filter((event) => event.type === "session.text.delta")
      expect(texts.map((event) => event.data.delta)).toEqual(["Whole"])
    } finally {
      watcher.stop()
    }

    const leaked = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        { type: "text_delta", sessionId: "s1", messageId: 2, delta: "x s3cret-pw" },
        { type: "done" },
      ]),
    )
    const leakedWatch = watchEvents(leaked.backend)
    try {
      expect(await leaked.backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => leakedWatch.events.some((event) => event.type === "session.execution.succeeded"),
        "leaked turn succeeded",
      )
      const text = leakedWatch.events.find((event) => event.type === "session.text.delta")
      expect(String(text?.data.delta)).toContain("[redacted]")
      expect(String(text?.data.delta)).not.toContain("s3cret-pw")
    } finally {
      leakedWatch.stop()
    }
  })
})
