import { describe, expect, it } from "vitest"
import type { InfoResponse } from "../src/index"
import {
  APP_STATUSES,
  EVENT,
  approveMcpToolsRequestSchema,
  createCustomRuleRequestSchema,
  createMcpServerRequestSchema,
  eventEnvelopeSchema,
  markHandoffHandledRequestSchema,
  messageSchema,
  offeredVariant,
  partSchema,
  promptRequestSchema,
  putAgentInstructionsRequestSchema,
  runMcpToolRequestSchema,
  setMcpToolPolicyRequestSchema,
  setSessionFlagsRequestSchema,
  updateCustomRuleRequestSchema,
} from "../src/index"

describe("contracts", () => {
  it("keeps event names unique", () => {
    const names = Object.values(EVENT)
    expect(new Set(names).size).toBe(names.length)
  })

  it("covers every MCP server status exactly once", () => {
    expect(APP_STATUSES).toEqual([
      "connected",
      "pending",
      "disabled",
      "failed",
      "needs_auth",
    ])
    expect(new Set(APP_STATUSES).size).toBe(APP_STATUSES.length)
  })

  it("accepts a message with every part kind", () => {
    const message = {
      id: "msg_1",
      sessionID: "ses_1",
      role: "assistant" as const,
      created: 1,
      status: "complete" as const,
      parts: [
        { type: "text", id: "part_1", text: "hello" },
        { type: "reasoning", id: "part_2", text: "thinking" },
        { type: "tool", id: "part_3", callID: "call_1", name: "bash", status: "success" },
        { type: "error", id: "part_4", message: "boom", retryable: true },
      ],
    }

    expect(messageSchema.parse(message)).toEqual(message)
  })

  it("rejects an unknown part and an unknown status", () => {
    expect(partSchema.safeParse({ type: "image", id: "part_1" }).success).toBe(false)
    expect(
      messageSchema.safeParse({
        id: "msg_1",
        sessionID: "ses_1",
        role: "assistant",
        created: 1,
        status: "finished",
        parts: [],
      }).success,
    ).toBe(false)
  })

  it("bounds the prompt length", () => {
    expect(promptRequestSchema.safeParse({ text: "   " }).success).toBe(true)
    expect(promptRequestSchema.safeParse({ text: "" }).success).toBe(false)
    expect(promptRequestSchema.safeParse({ text: "a".repeat(32_001) }).success).toBe(false)
  })

  it("accepts only queue as an explicit delivery mode", () => {
    expect(promptRequestSchema.safeParse({ text: "hi", delivery: "queue" }).success).toBe(true)
    expect(promptRequestSchema.safeParse({ text: "hi" }).success).toBe(true)
    expect(promptRequestSchema.safeParse({ text: "hi", delivery: "steer" }).success).toBe(false)
  })

  it("types an unreachable host without server info", () => {
    const info: InfoResponse = {
      host: { reachable: false },
      server: null,
      models: [],
      agents: [],
      scenario: "live",
      dictation: { enabled: false, maxSeconds: 60, maxBytes: 1 },
      code: { offered: true, configured: false, expectedVersion: "2.3.0" },
      apps: { available: false },
      // No `origin`: an older BFF shape stays assignable (additive field, #104).
      artifacts: { available: false },
    }

    expect(info.host.reachable).toBe(false)
    expect(info.server).toBeNull()
  })

  it("carries the configured artifact origin when the surface reports one", () => {
    const configured: InfoResponse["artifacts"] = {
      available: true,
      origin: "https://artifacts.example.test",
    }
    const unavailable: InfoResponse["artifacts"] = { available: false, origin: null }
    expect(configured.origin).toBe("https://artifacts.example.test")
    expect(unavailable.origin).toBeNull()
  })

  it("requires an event type and data object", () => {
    expect(
      eventEnvelopeSchema.safeParse({ id: "evt_1", created: 1, type: EVENT.textDelta, data: {} })
        .success,
    ).toBe(true)
    expect(eventEnvelopeSchema.safeParse({ id: "evt_1", created: 1 }).success).toBe(false)
  })

  it("requires at least one session flag and boolean values only", () => {
    expect(setSessionFlagsRequestSchema.safeParse({ pinned: true }).success).toBe(true)
    expect(setSessionFlagsRequestSchema.safeParse({ archived: false }).success).toBe(true)
    expect(
      setSessionFlagsRequestSchema.safeParse({ pinned: true, archived: true }).success,
    ).toBe(true)
    expect(setSessionFlagsRequestSchema.safeParse({}).success).toBe(false)
    expect(setSessionFlagsRequestSchema.safeParse({ pinned: "yes" }).success).toBe(false)
  })

  it("validates MCP server creation names, transports and auth combinations", () => {
    const base = { name: "docs", transport: "url", url: "https://example.test/mcp" }
    expect(createMcpServerRequestSchema.safeParse(base).success).toBe(true)
    expect(
      createMcpServerRequestSchema.safeParse({
        ...base,
        auth: { kind: "header", name: "X-Key", value: "v" },
      }).success,
    ).toBe(true)
    expect(
      createMcpServerRequestSchema.safeParse({
        ...base,
        auth: { kind: "header", value: "v" },
      }).success,
    ).toBe(true)
    expect(
      createMcpServerRequestSchema.safeParse({
        ...base,
        auth: { kind: "bearer", value: "tok-secret" },
      }).success,
    ).toBe(true)
    // Header names are RFC 7230 tokens, Hans' `valid_header_name` mirrored.
    expect(
      createMcpServerRequestSchema.safeParse({
        ...base,
        auth: { kind: "header", name: "X-Custom.Header_1~x", value: "v" },
      }).success,
    ).toBe(true)
    // https anywhere; http only to loopback/LAN/single-label targets.
    for (const url of [
      "https://example.test/mcp",
      "https://example.test:8443/mcp?q=1",
      "http://localhost:8787/mcp",
      "http://127.0.0.1/mcp",
      "http://192.168.1.20/mcp",
      "http://[fd12::1]/mcp",
      "https://169.254.169.254/mcp",
      "http://nas-box/mcp",
      "http://[::1]:8787/mcp",
    ]) {
      expect(createMcpServerRequestSchema.safeParse({ ...base, url }).success).toBe(true)
    }
    for (const body of [
      { ...base, name: "bad__name" },
      // Reserved host-owned Google sidecar names (#87): a user row with one
      // could never be removed, so create rejects them.
      { ...base, name: "gmail-mcp" },
      { ...base, name: "calendar-mcp" },
      { ...base, name: "has space" },
      { ...base, name: "has/slash" },
      { ...base, name: "" },
      { ...base, name: "x".repeat(65) },
      { ...base, transport: "stdio" },
      { ...base, url: "" },
      { ...base, url: "ftp://example.test/mcp" },
      { ...base, url: "https://user:pass@example.test/mcp" },
      { ...base, url: "https://user@example.test/mcp" },
      { ...base, url: "https://example.test/mcp#frag" },
      { ...base, url: "http://example.test/mcp" },
      { ...base, url: "http://8.8.8.8/mcp" },
      // Link-local is excluded for http (Hans `is_loopback_or_lan`): it
      // reaches cloud metadata; https to the same target stays allowed.
      { ...base, url: "http://169.254.169.254/latest/meta-data/" },
      { ...base, url: "http://169.254.1.1/mcp" },
      { ...base, url: "http://[fe80::1]/mcp" },
      { ...base, url: "HTTPS://example.test/mcp" },
      { ...base, url: "example.test/mcp" },
      { ...base, description: "d".repeat(513) },
      { ...base, auth: { kind: "none", value: "v" } },
      { ...base, auth: { kind: "none", name: "X-Key" } },
      { ...base, auth: { kind: "header" } },
      { ...base, auth: { kind: "bearer", name: "X-Key", value: "v" } },
      { ...base, auth: { kind: "bearer" } },
      { ...base, auth: { kind: "oauth", value: "v" } },
      { ...base, auth: { kind: "header", name: "X-Key\r\nInjected: 1", value: "v" } },
      { ...base, auth: { kind: "header", name: "X-Key", value: "v\r\nInjected: 1" } },
      { ...base, auth: { kind: "bearer", value: "tok\nen" } },
      { ...base, auth: { kind: "bearer", value: "tok\u007f" } },
      { ...base, auth: { kind: "bearer", value: "tok\u0085en" } },
      { ...base, auth: { kind: "header", name: "X Key", value: "v" } },
      { ...base, auth: { kind: "header", name: "X-Kéy", value: "v" } },
      { ...base, auth: { kind: "header", name: "X-Key:", value: "v" } },
    ]) {
      expect(createMcpServerRequestSchema.safeParse(body).success).toBe(false)
    }
  })

  it("validates per-tool patch, approve and run bodies", () => {
    expect(setMcpToolPolicyRequestSchema.safeParse({ enabled: true }).success).toBe(true)
    expect(setMcpToolPolicyRequestSchema.safeParse({ mode: "ask" }).success).toBe(true)
    expect(setMcpToolPolicyRequestSchema.safeParse({}).success).toBe(false)
    expect(setMcpToolPolicyRequestSchema.safeParse({ mode: "sometimes" }).success).toBe(false)

    expect(approveMcpToolsRequestSchema.safeParse({ tools: ["search"] }).success).toBe(true)
    expect(approveMcpToolsRequestSchema.safeParse({ all: true }).success).toBe(true)
    expect(approveMcpToolsRequestSchema.safeParse({}).success).toBe(false)
    expect(approveMcpToolsRequestSchema.safeParse({ all: false }).success).toBe(false)
    expect(
      approveMcpToolsRequestSchema.safeParse({ tools: ["search"], all: true }).success,
    ).toBe(false)
    expect(approveMcpToolsRequestSchema.safeParse({ tools: [] }).success).toBe(false)

    expect(runMcpToolRequestSchema.safeParse({ arguments: { q: "x" } }).success).toBe(true)
    expect(
      runMcpToolRequestSchema.safeParse({ arguments: {}, approved: true }).success,
    ).toBe(true)
    expect(runMcpToolRequestSchema.safeParse({ arguments: [] }).success).toBe(false)
    expect(runMcpToolRequestSchema.safeParse({}).success).toBe(false)
  })

  it("validates instructions, rule and handoff bodies including the caps", () => {
    expect(
      putAgentInstructionsRequestSchema.safeParse({ instructions: "x".repeat(8_000) })
        .success,
    ).toBe(true)
    expect(
      putAgentInstructionsRequestSchema.safeParse({ instructions: "x".repeat(8_001) })
        .success,
    ).toBe(false)
    expect(putAgentInstructionsRequestSchema.safeParse({}).success).toBe(false)

    expect(
      createCustomRuleRequestSchema.safeParse({
        actionPattern: { tool: "send" },
        mode: "ask",
      }).success,
    ).toBe(true)
    for (const body of [
      { actionPattern: { server: "mail" }, mode: "auto" },
      { actionPattern: { resource: "inbox/*" }, mode: "auto" },
      { actionPattern: {}, mode: "auto" },
      { actionPattern: { tool: "has space" }, mode: "auto" },
      { actionPattern: { tool: "send" }, mode: "sometimes" },
      { actionPattern: { tool: "send" }, mode: "auto", note: "n".repeat(1_001) },
    ]) {
      expect(createCustomRuleRequestSchema.safeParse(body).success).toBe(false)
    }

    expect(updateCustomRuleRequestSchema.safeParse({ note: null }).success).toBe(true)
    expect(updateCustomRuleRequestSchema.safeParse({ mode: "handoff" }).success).toBe(true)
    expect(updateCustomRuleRequestSchema.safeParse({}).success).toBe(false)

    expect(markHandoffHandledRequestSchema.safeParse({ status: "handled" }).success).toBe(
      true,
    )
    expect(markHandoffHandledRequestSchema.safeParse({ status: "dismissed" }).success).toBe(
      false,
    )
  })

  it("keeps a variant only while the catalogue still offers it", () => {
    expect(offeredVariant("fast", ["fast", "deep"])).toBe("fast")
    expect(offeredVariant("gone", ["fast", "deep"])).toBeUndefined()
    expect(offeredVariant("fast", [])).toBeUndefined()
    expect(offeredVariant(undefined, ["fast"])).toBeUndefined()
  })
})
