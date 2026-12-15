import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import { waitFor } from "./live-helpers"
import { hansBackend, sseResponse, watchEvents } from "./hans-helpers"

function delta(frame: Record<string, unknown>): Record<string, unknown> {
  return { sessionId: "s1", messageId: 2, ...frame }
}

describe("Hans streaming-safe deltas", () => {
  it("preserves layout whitespace and suppresses the final whole text once", async () => {
    const content = "Hello world\n  code"
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        delta({ type: "text_delta", delta: "Hello" }),
        delta({ type: "text_delta", delta: " " }),
        delta({ type: "text_delta", delta: "world" }),
        delta({ type: "text_delta", delta: "\n  code" }),
        {
          type: "assistant",
          message: { id: 2, role: "assistant", content },
        },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "whitespace stream succeeded",
      )
      const deltas = watcher.events
        .filter((event) => event.type === "session.text.delta")
        .map((event) => String(event.data.delta))
      expect(deltas.join("")).toBe(content)
    } finally {
      watcher.stop()
    }

    const whitespace = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        delta({ type: "text_delta", delta: " " }),
        {
          type: "assistant",
          message: { id: 2, role: "assistant", content: " " },
        },
        { type: "done" },
      ]),
    )
    const wsWatch = watchEvents(whitespace.backend)
    try {
      expect(await whitespace.backend.prompt("s1", { text: "hi" })).toEqual({
        messageID: "1",
      })
      await waitFor(
        () => wsWatch.events.some((event) => event.type === "session.execution.succeeded"),
        "whitespace fragment succeeded",
      )
      const deltas = wsWatch.events
        .filter((event) => event.type === "session.text.delta")
        .map((event) => String(event.data.delta))
      expect(deltas.join("")).toBe(" ")
    } finally {
      wsWatch.stop()
    }

    const empty = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        delta({ type: "text_delta", delta: "" }),
        {
          type: "assistant",
          message: { id: 2, role: "assistant", content: "whole" },
        },
        { type: "done" },
      ]),
    )
    const emptyWatch = watchEvents(empty.backend)
    try {
      expect(await empty.backend.prompt("s1", { text: "hi" })).toEqual({
        messageID: "1",
      })
      await waitFor(
        () => emptyWatch.events.some((event) => event.type === "session.execution.succeeded"),
        "empty fragment succeeded",
      )
      const deltas = emptyWatch.events
        .filter((event) => event.type === "session.text.delta")
        .map((event) => String(event.data.delta))
      expect(deltas.join("")).toBe("whole")
    } finally {
      emptyWatch.stop()
    }
  })

  it("redacts a password split across text and reasoning fragments", async () => {
    const prefix = "01234567890123456789012345"
    const fragment = `${prefix} before s3cre`
    const rest = "t-pw after"
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        delta({ type: "text_delta", delta: fragment }),
        delta({ type: "text_delta", delta: rest }),
        delta({ type: "reasoning_delta", delta: "think s3cret-" }),
        delta({ type: "reasoning_delta", delta: "pw done" }),
        {
          type: "assistant",
          message: {
            id: 2,
            role: "assistant",
            content: `${prefix} before s3cret-pw after`,
          },
        },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "split secret stream succeeded",
      )
      const text = watcher.events
        .filter((event) => event.type === "session.text.delta")
        .map((event) => String(event.data.delta))
        .join("")
      const reasoning = watcher.events
        .filter((event) => event.type === "session.reasoning.delta")
        .map((event) => String(event.data.delta))
        .join("")
      expect(text).toBe(`${prefix} before [redacted] after`)
      expect(reasoning).toBe("think [redacted] done")
      expect(text).not.toContain("s3cret-pw")
      expect(reasoning).not.toContain("s3cret-pw")
    } finally {
      watcher.stop()
    }
  })

  it("redacts a double-spaced password split across fragments", async () => {
    const { backend } = hansBackend(
      () =>
        sseResponse([
          { type: "user", message: { id: 1, role: "user", content: "hi" } },
          delta({ type: "text_delta", delta: "beta split " }),
          delta({ type: "text_delta", delta: " secret gamma" }),
          delta({ type: "reasoning_delta", delta: "think split " }),
          delta({ type: "reasoning_delta", delta: " secret done" }),
          { type: "done" },
        ]),
      { password: "split secret" },
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "double-space stream succeeded",
      )
      const text = watcher.events
        .filter((event) => event.type === "session.text.delta")
        .map((event) => String(event.data.delta))
        .join("")
      const reasoning = watcher.events
        .filter((event) => event.type === "session.reasoning.delta")
        .map((event) => String(event.data.delta))
        .join("")
      expect(text).toBe("beta [redacted] gamma")
      expect(reasoning).toBe("think [redacted] done")
    } finally {
      watcher.stop()
    }
  })

  it("keeps whitespace in parsed tool arguments and stream-sanitizes raw fragments", async () => {
    const args = JSON.stringify({ cmd: "echo  two\n  lines" })
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        delta({ type: "tool_args_delta", toolCallId: "c1", delta: args.slice(0, 10) }),
        delta({ type: "tool_args_delta", toolCallId: "c1", delta: args.slice(10) }),
        delta({ type: "tool_args_delta", toolCallId: "c2", delta: "raw  s3cret-" }),
        delta({ type: "tool_args_delta", toolCallId: "c2", delta: "pw  keep" }),
        { type: "tool_call", id: "c1", name: "bash" },
        { type: "tool_call", id: "c2", name: "bash" },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "tool args stream succeeded",
      )
      const parts = watcher.events
        .filter((event) => event.type === "session.tool.updated")
        .map((event) => event.data.part as ToolPart)
      const parsed = parts.find((part) => part.callID === "c1")
      expect(JSON.parse(parsed?.input ?? "{}")).toEqual({ cmd: "echo  two\n  lines" })
      expect(parts.find((part) => part.callID === "c2")?.input).toBe(
        "raw  [redacted]  keep",
      )
    } finally {
      watcher.stop()
    }
  })
})
