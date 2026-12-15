import { describe, expect, it } from "vitest"
import { waitFor } from "./live-helpers"
import {
  HANS_GATE_REPLY_LIMIT,
  HansGateReplies,
} from "../src/hans-gate-replies"
import {
  controlledSse,
  hansBackend,
  jsonResponse,
  sseResponse,
  watchEvents,
} from "./hans-helpers"

describe("Hans gate reply dedup", () => {
  it("emits replied events at most once per id across frame and local paths", async () => {
    const controlled = controlledSse()
    const { backend } = hansBackend((call) => {
      if (call.method === "POST" && call.url.endsWith("/messages")) {
        return controlled.response
      }
      if (call.method === "POST" && call.url.includes("/permissions/")) {
        return jsonResponse({ id: "permission", decision: "allow" })
      }
      if (call.method === "POST" && call.url.includes("/forms/")) {
        return jsonResponse({ id: "form", status: "answered" })
      }
      return jsonResponse({}, 404)
    })
    const watcher = watchEvents(backend)
    try {
      controlled.push({
        type: "user",
        message: { id: 1, role: "user", content: "go" },
      })
      expect(await backend.prompt("s1", { text: "go" })).toEqual({ messageID: "1" })

      // Frame first, then a local reply for the same permission id.
      controlled.push({
        type: "permission_replied",
        sessionId: "s1",
        requestId: "per_frame",
        tool: "shell",
        decision: "allow",
      })
      await waitFor(
        () =>
          watcher.events.some(
            (event) =>
              event.type === "permission.replied" &&
              event.data.requestID === "per_frame",
          ),
        "frame permission reply",
      )
      await backend.replyPermission("s1", "per_frame", "once")

      // Local reply first, then a frame for the same permission id.
      await backend.replyPermission("s1", "per_local", "deny")
      await waitFor(
        () =>
          watcher.events.some(
            (event) =>
              event.type === "permission.replied" &&
              event.data.requestID === "per_local",
          ),
        "local permission reply",
      )
      controlled.push({
        type: "permission_replied",
        sessionId: "s1",
        requestId: "per_local",
        tool: "shell",
        decision: "deny",
      })

      // Same for forms: local reply remains the fallback, the frame is dropped.
      await backend.replyForm("s1", "frm_local", { answer: "yes" })
      await waitFor(
        () =>
          watcher.events.some(
            (event) =>
              event.type === "form.replied" && event.data.id === "frm_local",
          ),
        "local form reply",
      )
      controlled.push({
        type: "form_replied",
        sessionId: "s1",
        formId: "frm_local",
        decision: "answered",
      })
      controlled.push({ type: "done" })
      controlled.close()
      await waitFor(
        () =>
          watcher.events.some(
            (event) => event.type === "session.execution.succeeded",
          ),
        "turn finished",
      )

      const replies = watcher.events.filter(
        (event) => event.type === "permission.replied",
      )
      expect(replies).toHaveLength(2)
      expect(
        replies.find((event) => event.data.requestID === "per_frame")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "per_frame",
        decision: "once",
      })
      expect(
        replies.find((event) => event.data.requestID === "per_local")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "per_local",
        decision: "deny",
      })
      const forms = watcher.events.filter(
        (event) => event.type === "form.replied",
      )
      expect(forms).toHaveLength(1)
      expect(forms[0]?.data).toEqual({
        sessionID: "s1",
        id: "frm_local",
        answer: { answer: "yes" },
      })
    } finally {
      watcher.stop()
    }
  })

  it("clears expired and cancelled permission frames without a denial decision", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "go" } },
        {
          type: "permission_replied",
          sessionId: "s1",
          requestId: "per_expired",
          tool: "shell",
          decision: "expired",
        },
        {
          type: "permission_replied",
          sessionId: "s1",
          requestId: "per_cancelled",
          tool: "shell",
          decision: "cancelled",
        },
        {
          type: "permission_replied",
          sessionId: "s1",
          requestId: "per_denied",
          tool: "shell",
          decision: "deny",
        },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "go" })).toEqual({
        messageID: "1",
      })
      await waitFor(
        () =>
          watcher.events.some(
            (event) => event.type === "session.execution.succeeded",
          ),
        "reply frames finished",
      )
      const replies = watcher.events.filter(
        (event) => event.type === "permission.replied",
      )
      expect(replies).toHaveLength(3)
      expect(
        replies.find((event) => event.data.requestID === "per_expired")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "per_expired",
        outcome: "expired",
      })
      expect(
        replies.find((event) => event.data.requestID === "per_cancelled")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "per_cancelled",
        outcome: "cancelled",
      })
      expect(
        replies.find((event) => event.data.requestID === "per_denied")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "per_denied",
        decision: "deny",
      })
    } finally {
      watcher.stop()
    }
  })

  it("bounds the dedup tracker to the most recent ids", () => {
    const tracker = new HansGateReplies()
    for (let index = 0; index < HANS_GATE_REPLY_LIMIT; index += 1) {
      expect(tracker.claim("permission.replied", `per_${index}`)).toBe(true)
    }
    expect(tracker.size).toBe(HANS_GATE_REPLY_LIMIT)
    expect(tracker.claim("permission.replied", "per_0")).toBe(false)
    expect(tracker.claim("permission.replied", "overflow")).toBe(true)
    expect(tracker.size).toBe(HANS_GATE_REPLY_LIMIT)
    // The oldest id was evicted and can be claimed again; ids are namespaced
    // by event type so a form and permission id never collide.
    expect(tracker.claim("permission.replied", "per_0")).toBe(true)
    expect(tracker.claim("form.replied", "per_0")).toBe(true)
  })
})
