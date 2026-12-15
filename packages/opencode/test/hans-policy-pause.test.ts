import { describe, expect, it } from "vitest"
import { hansBackend, jsonResponse, rejectsWith, SESSION_ROW } from "./hans-helpers"

describe("Hans session pause/resume (#65)", () => {
  it("pauses and resumes with an empty-object body and answers the refreshed row", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/pause")) {
        return jsonResponse({ ...SESSION_ROW, paused: true, pausedAt: 3_000 })
      }
      if (call.url.endsWith("/resume")) {
        return jsonResponse({ ...SESSION_ROW, paused: false, pausedAt: null })
      }
      return jsonResponse({}, 404)
    })

    const paused = await backend.pauseSession("s1")
    expect(paused.paused).toBe(true)
    expect(calls.at(-1)?.method).toBe("POST")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/sessions/s1/pause")
    expect(calls.at(-1)?.body).toEqual({})

    const resumed = await backend.resumeSession("s1")
    expect(resumed.paused).toBe(false)
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/sessions/s1/resume")
    expect(calls.at(-1)?.body).toEqual({})
  })

  it("rejects empty and dot-segment session ids before any request", async () => {
    const { backend, calls } = hansBackend(() =>
      jsonResponse({ ...SESSION_ROW, paused: true }),
    )
    for (const id of ["..", ".", "", " .. ", "  "]) {
      await rejectsWith(backend.pauseSession(id), "invalid")
      await rejectsWith(backend.resumeSession(id), "invalid")
    }
    expect(calls).toHaveLength(0)
  })

  it("reads a missing paused field as false and maps unknown sessions to not_found", async () => {
    const { backend } = hansBackend((call) => {
      if (call.url.endsWith("/pause")) return jsonResponse({ ...SESSION_ROW })
      return jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404)
    })
    expect((await backend.pauseSession("s1")).paused).toBe(false)
    await rejectsWith(backend.resumeSession("gone"), "not_found")
  })

  it("maps a paused prompt refusal to conflict with the pinned sanitized wording", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ _tag: "Conflict", message: "session is paused" }, 409),
    )
    const error = await rejectsWith(backend.prompt("s1", { text: "hi" }), "conflict")
    expect(error.message).toBe("session is paused")

    const noisy = hansBackend(() =>
      jsonResponse({ _tag: "Conflict", message: "session is paused s3cret-pw" }, 409),
    )
    const pinned = await rejectsWith(noisy.backend.prompt("s1", { text: "hi" }), "conflict")
    expect(pinned.message).toBe("session is paused")
    expect(pinned.message).not.toContain("s3cret-pw")
  })
})

describe("Hans per-agent instructions (#64)", () => {
  it("reads and writes instructions for one agent only", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET") {
        return jsonResponse({ instructions: "Be terse", agent: "build" })
      }
      return jsonResponse({ instructions: "Be kind", agent: "build" })
    })
    expect(await backend.getAgentInstructions("build")).toEqual({
      agent: "build",
      instructions: "Be terse",
    })
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/agents/build/instructions",
    )

    expect(await backend.putAgentInstructions("build", "Be kind")).toEqual({
      agent: "build",
      instructions: "Be kind",
    })
    expect(calls.at(-1)?.method).toBe("PUT")
    expect(calls.at(-1)?.body).toEqual({ instructions: "Be kind" })
  })

  it("rejects over-cap text locally as invalid without a request", async () => {
    const { backend, calls } = hansBackend(() => jsonResponse({ instructions: "" }))
    const before = calls.length
    const error = await rejectsWith(
      backend.putAgentInstructions("build", "x".repeat(8_001)),
      "invalid",
    )
    expect(error.message).toContain("8000")
    expect(calls.length).toBe(before)
    // Exactly at the cap is forwarded.
    await backend.putAgentInstructions("build", "x".repeat(8_000))
    expect(calls.length).toBe(before + 1)
  })

  it("caps instructions read back from the host at 8000 characters", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ instructions: "y".repeat(9_000), agent: "build" }),
    )
    const read = await backend.getAgentInstructions("build")
    expect(read.instructions).toHaveLength(8_000)
    expect(read.instructions.endsWith("…")).toBe(true)
  })

  it("caps instruction reads by code point, never splitting a surrogate pair", async () => {
    const exact = hansBackend(() =>
      jsonResponse({ instructions: "😀".repeat(8_000), agent: "build" }),
    )
    const intact = await exact.backend.getAgentInstructions("build")
    // 8000 astral code points = 16000 UTF-16 units, all intact, no ellipsis.
    expect(Array.from(intact.instructions)).toHaveLength(8_000)
    expect(intact.instructions).toBe("😀".repeat(8_000))

    const over = hansBackend(() =>
      jsonResponse({ instructions: "😀".repeat(9_000), agent: "build" }),
    )
    const capped = await over.backend.getAgentInstructions("build")
    expect(Array.from(capped.instructions)).toHaveLength(8_000)
    expect(capped.instructions.endsWith("…")).toBe(true)
    expect(capped.instructions.startsWith("😀")).toBe(true)
  })

  it("round-trips multi-line instructions without flattening, still redacting secrets", async () => {
    const text = "line one\nline two\n\n  indented\tkept"
    const { backend } = hansBackend(() =>
      jsonResponse({ instructions: text, agent: "build" }),
    )
    expect((await backend.getAgentInstructions("build")).instructions).toBe(text)

    const leaky = hansBackend(() =>
      jsonResponse({ instructions: "keep\ns3cret-pw\nkeep2", agent: "build" }),
    )
    const redacted = (await leaky.backend.getAgentInstructions("build")).instructions
    expect(redacted).toBe("keep\n[redacted]\nkeep2")
  })

  it("normalizes CR line endings to LF on instruction reads without losing redaction", async () => {
    const endings = hansBackend(() =>
      jsonResponse({ instructions: "line1\r\nline2\rline3", agent: "build" }),
    )
    expect((await endings.backend.getAgentInstructions("build")).instructions).toBe(
      "line1\nline2\nline3",
    )

    // A whitespace-password echoed split by CR is still one redaction.
    const leaky = hansBackend(
      () => jsonResponse({ instructions: "keep\ns3cret\rpw\nkeep2", agent: "build" }),
      { password: "s3cret pw" },
    )
    expect((await leaky.backend.getAgentInstructions("build")).instructions).toBe(
      "keep\n[redacted]\nkeep2",
    )
  })

  it("maps Hans' unknown-agent 400 to invalid and rejects an empty agent id locally", async () => {
    const { backend, calls } = hansBackend(() =>
      jsonResponse({ _tag: "BadRequest", message: "unknown agent" }, 400),
    )
    const error = await rejectsWith(backend.getAgentInstructions("nope"), "invalid")
    expect(error.message).toBe("unknown agent")
    const before = calls.length
    await rejectsWith(backend.getAgentInstructions("  "), "invalid")
    await rejectsWith(backend.putAgentInstructions("", "x"), "invalid")
    await rejectsWith(backend.getAgentInstructions(".."), "invalid")
    await rejectsWith(backend.updateRule("..", { mode: "auto" }), "invalid")
    await rejectsWith(backend.deleteRule("."), "invalid")
    await rejectsWith(backend.markHandoffHandled("s1", ".."), "invalid")
    expect(calls.length).toBe(before)
  })
})

const RULE_ROW = {
  id: "rule_1",
  actionPattern: { tool: "send_message", server: "mail", resource: "inbox/*" },
  mode: "ask",
  note: "Ask before sending",
  createdAt: 1_000,
  updatedAt: 2_000,
}

describe("Hans custom rules and handoffs (#64)", () => {
  it("lists rules from the data envelope and skips malformed rows", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        data: [
          RULE_ROW,
          {
            id: "rule_2",
            actionPattern: { tool: "read" },
            mode: "auto",
            note: "",
            createdAt: 3,
          },
          { actionPattern: {}, mode: "ask" },
        ],
      }),
    )
    const rules = await backend.listRules()
    expect(rules).toHaveLength(2)
    expect(rules[0]).toEqual(RULE_ROW)
    expect(rules[1]).toMatchObject({
      id: "rule_2",
      actionPattern: { tool: "read" },
      mode: "auto",
      createdAt: 3,
      updatedAt: 0,
    })
    // Hans serializes a stored empty note as ""; it must not read as absent.
    expect(rules[1]?.note).toBe("")
  })

  it("caps a rules list read at 1000 entries", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        data: Array.from({ length: 1001 }, (_, index) => ({
          id: `rule_${index}`,
          actionPattern: { tool: "read" },
          mode: "auto",
          createdAt: index,
        })),
      }),
    )
    const rules = await backend.listRules()
    expect(rules).toHaveLength(1000)
    expect(rules.at(-1)?.id).toBe("rule_999")
  })

  it("caps a handoffs list read at 1000 entries", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        data: Array.from({ length: 1001 }, (_, index) => ({
          id: `ho_${index}`,
          sessionId: "s1",
          status: "pending",
        })),
      }),
    )
    const handoffs = await backend.listSessionHandoffs("s1")
    expect(handoffs).toHaveLength(1000)
    expect(handoffs.at(-1)?.id).toBe("ho_999")
  })

  it("creates, patches (note null clears) and deletes rules with contract bodies", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "POST") return jsonResponse(RULE_ROW, 201)
      if (call.url.endsWith("/rules/rule_1")) {
        return jsonResponse({ ...RULE_ROW, note: undefined, mode: "handoff" })
      }
      return jsonResponse({ ok: true })
    })

    const created = await backend.createRule({
      actionPattern: { tool: "send_message", server: "mail", resource: "inbox/*" },
      mode: "ask",
      note: "Ask before sending",
    })
    expect(created).toEqual(RULE_ROW)
    expect(calls.at(-1)?.body).toEqual({
      actionPattern: { tool: "send_message", server: "mail", resource: "inbox/*" },
      mode: "ask",
      note: "Ask before sending",
    })

    await backend.updateRule("rule_1", { mode: "handoff", note: null })
    expect(calls.at(-1)?.method).toBe("PATCH")
    expect(calls.at(-1)?.body).toEqual({ mode: "handoff", note: null })

    // An explicitly empty note is sent as "" (Hans stores Some("")), and a
    // stored "" reads back as "" rather than an absent note.
    await backend.updateRule("rule_1", { note: "" })
    expect(calls.at(-1)?.body).toEqual({ note: "" })

    await backend.deleteRule("rule_1")
    expect(calls.at(-1)?.method).toBe("DELETE")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/rules/rule_1")

    const before = calls.length
    await rejectsWith(backend.updateRule("rule_1", {}), "invalid")
    expect(calls.length).toBe(before)
  })

  it("maps unknown rules to not_found", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404),
    )
    await rejectsWith(backend.updateRule("rule_gone", { mode: "auto" }), "not_found")
    await rejectsWith(backend.deleteRule("rule_gone"), "not_found")
  })

  it("lists handoffs with sanitized detail and marks one handled", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET") {
        return jsonResponse({
          data: [
            {
              id: "ho_1",
              sessionId: "s1",
              ruleId: "rule_1",
              tool: "send_message",
              status: "pending",
              detail: { resource: "inbox/1", token: "s3cret-pw" },
              createdAt: 1_500,
              handledAt: null,
            },
            { sessionId: "s1" },
          ],
        })
      }
      return jsonResponse({ id: "ho_1", status: "handled" })
    })

    const handoffs = await backend.listSessionHandoffs("s1")
    expect(handoffs).toHaveLength(1)
    expect(handoffs[0]).toMatchObject({
      id: "ho_1",
      sessionID: "s1",
      ruleID: "rule_1",
      tool: "send_message",
      status: "pending",
      createdAt: 1_500,
      handledAt: null,
    })
    expect(handoffs[0]?.detail).toEqual({ resource: "inbox/1", token: "[redacted]" })

    await backend.markHandoffHandled("s1", "ho_1")
    expect(calls.at(-1)?.method).toBe("PATCH")
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/handoffs/ho_1",
    )
    expect(calls.at(-1)?.body).toEqual({ status: "handled" })
  })
})
