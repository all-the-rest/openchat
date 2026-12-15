import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"
import { rejectsWith } from "./hans-helpers"

function fake(): FakeBackend {
  return new FakeBackend({ delayMs: 0, now: () => 1_000 })
}

describe("FakeBackend MCP admin (#70)", () => {
  it("creates a disabled user server, rejects duplicates and bad auth combos, and deletes only user servers", async () => {
    const backend = fake()
    const created = await backend.createMcpServer({
      name: "docs",
      description: "Docs",
      transport: "url",
      url: "https://example.test/mcp",
      auth: { kind: "bearer", value: "tok" },
    })
    expect(created).toEqual({
      name: "docs",
      description: "Docs",
      transport: "url",
      status: "disabled",
      managedBy: "api",
    })
    const listed = await backend.listApps()
    expect(listed.servers).toContainEqual(
      expect.objectContaining({ name: "docs", status: "disabled" }),
    )
    await rejectsWith(
      backend.createMcpServer({
        name: "docs",
        transport: "url",
        url: "https://example.test/mcp",
      }),
      "conflict",
    )
    await rejectsWith(
      backend.createMcpServer({
        name: "other",
        transport: "url",
        url: "https://example.test/mcp",
        auth: { kind: "none", value: "tok" },
      }),
      "invalid",
    )

    const detail = await backend.listMcpTools("docs")
    expect(detail.tools).toEqual([
      expect.objectContaining({ name: "ping", pending: true, enabled: false }),
    ])

    await backend.deleteMcpServer("docs")
    await rejectsWith(backend.listMcpTools("docs"), "not_found")
    // Seeded rows are operator-managed, like Hans host-configured servers.
    const error = await rejectsWith(backend.deleteMcpServer("filesystem"), "conflict")
    expect(error.message).toContain("operator-managed")
  })

  it("probes from stored status and heals needs_auth on reconnect", async () => {
    const backend = fake()
    const ready = await backend.testMcpServer("filesystem")
    expect(ready).toMatchObject({ status: "ready", error: null, toolCount: 3 })
    expect(ready.tools).toContain("read_file")

    const needsAuth = await backend.testMcpServer("github")
    expect(needsAuth).toMatchObject({ status: "needs_auth", error: "authentication_failed" })

    const healed = await backend.reconnectMcpServer("github")
    expect(healed).toMatchObject({ status: "ready", disabled: false })
    expect(
      (await backend.listApps()).servers.find((server) => server.name === "github")?.status,
    ).toBe("connected")

    const disabled = await backend.reconnectMcpServer("notes")
    expect(disabled).toMatchObject({ status: "unavailable", disabled: true })
    await rejectsWith(backend.testMcpServer("gone"), "not_found")
  })

  it("probes a created server end to end: probe is side-effect-free, reconnect/connect connect it", async () => {
    const backend = fake()
    await backend.createMcpServer({
      name: "reachable-docs",
      transport: "url",
      url: "https://example.test/mcp",
    })
    // Like Hans, a probe answers ready without changing the stored status:
    // the row stays disabled until an explicit connect/reconnect.
    const tested = await backend.testMcpServer("reachable-docs")
    expect(tested).toMatchObject({ status: "ready", error: null, toolCount: 1 })
    expect(tested.tools).toEqual(["ping"])
    expect(
      (await backend.listApps()).servers.find((server) => server.name === "reachable-docs"),
    ).toMatchObject({ status: "disabled", managedBy: "api" })
    await backend.reconnectMcpServer("reachable-docs")
    const listed = await backend.listApps()
    const reachable = listed.servers.find((server) => server.name === "reachable-docs")
    expect(reachable).toMatchObject({ status: "connected", managedBy: "api" })
    // Seeded operator rows carry no owner marker and stay unmarked.
    expect(
      listed.servers.find((server) => server.name === "filesystem")?.managedBy,
    ).toBeUndefined()

    await backend.createMcpServer({
      name: "unreachable-docs",
      transport: "url",
      url: "https://unreachable.test/mcp",
    })
    const failed = await backend.testMcpServer("unreachable-docs")
    expect(failed).toMatchObject({ status: "unavailable", error: "unavailable", tools: [] })
    const reconnected = await backend.reconnectMcpServer("unreachable-docs")
    expect(reconnected).toMatchObject({ status: "unavailable", disabled: true })
    expect(
      (await backend.listApps()).servers.find((server) => server.name === "unreachable-docs"),
    ).toMatchObject({ status: "disabled", managedBy: "api" })
    // A created row may also connect directly; an operator-disabled row may not.
    await backend.connectApp("unreachable-docs")
    expect(
      (await backend.listApps()).servers.find((server) => server.name === "unreachable-docs")
        ?.status,
    ).toBe("connected")
    await rejectsWith(backend.connectApp("notes"), "conflict")
  })
})

describe("FakeBackend per-tool controls (#71)", () => {
  it("runs tools behind the same policy gates as Hans", async () => {
    const backend = fake()
    const ran = await backend.runMcpTool("filesystem", "read_file", {
      arguments: { path: "a.ts" },
    })
    expect(ran).toEqual({
      server: "filesystem",
      tool: "read_file",
      ok: true,
      result: { arguments: { path: "a.ts" } },
    })

    // write_file is ask-mode: approval is required, then it runs.
    await rejectsWith(
      backend.runMcpTool("filesystem", "write_file", { arguments: { path: "a" } }),
      "conflict",
    )
    expect(
      (
        await backend.runMcpTool("filesystem", "write_file", {
          arguments: { path: "a" },
          approved: true,
        })
      ).ok,
    ).toBe(true)

    // Block mode wins even over an approval.
    await backend.setMcpToolPolicy("filesystem", "write_file", { mode: "block" })
    const blocked = await rejectsWith(
      backend.runMcpTool("filesystem", "write_file", {
        arguments: { path: "a" },
        approved: true,
      }),
      "conflict",
    )
    expect(blocked.message).toContain("blocked")
  })

  it("keeps pending tools disabled until approved, then allows enable", async () => {
    const backend = fake()
    const before = await backend.listMcpTools("github")
    expect(before.tools[0]).toMatchObject({
      name: "create_issue",
      pending: true,
      enabled: false,
      classification: "write",
    })
    await rejectsWith(
      backend.runMcpTool("github", "create_issue", { arguments: {} }),
      "conflict",
    )
    await rejectsWith(
      backend.setMcpToolPolicy("github", "create_issue", { enabled: true }),
      "conflict",
    )
    await rejectsWith(backend.setMcpToolPolicy("github", "create_issue", {}), "invalid")
    await rejectsWith(
      backend.approveMcpTools("github", { tools: ["nope"] }),
      "not_found",
    )
    await rejectsWith(backend.approveMcpTools("github", {}), "invalid")

    const approved = await backend.approveMcpTools("github", {
      tools: ["create_issue"],
    })
    expect(approved.tools[0]).toMatchObject({ pending: false, approved: true })
    const enabled = await backend.setMcpToolPolicy("github", "create_issue", {
      enabled: true,
    })
    expect(enabled.enabled).toBe(true)
    // Still ask-mode until approved per run.
    await rejectsWith(
      backend.runMcpTool("github", "create_issue", { arguments: { title: "x" } }),
      "conflict",
    )
    expect(
      (
        await backend.runMcpTool("github", "create_issue", {
          arguments: { title: "x" },
          approved: true,
        })
      ).ok,
    ).toBe(true)

    const refreshed = await backend.refreshMcpTools("github")
    expect(refreshed.tools[0]).toMatchObject({ name: "create_issue", pending: false })
    await rejectsWith(backend.listMcpTools("gone"), "not_found")
    await rejectsWith(
      backend.runMcpTool("github", "gone_tool", { arguments: {} }),
      "not_found",
    )
  })

  it("refreshes filesystem once with an added, changed and removed tool (#71)", async () => {
    const backend = fake()
    const before = await backend.listMcpTools("filesystem")
    expect(before.tools.map((tool) => tool.name)).toEqual([
      "read_file",
      "write_file",
      "stat_file",
    ])

    const refreshed = await backend.refreshMcpTools("filesystem")
    expect(refreshed.tools.map((tool) => tool.name)).toEqual([
      "read_file",
      "write_file",
      "list_directory",
    ])
    expect(refreshed.tools.find((tool) => tool.name === "write_file")).toMatchObject({
      description: "Overwrite a workspace file.",
      approvedDescription: "Write a workspace file.",
      approvedClassification: "write",
      fingerprint: "fake-write_file-2",
      pending: true,
      approved: false,
      enabled: false,
    })
    expect(refreshed.tools.find((tool) => tool.name === "list_directory")).toMatchObject({
      classification: "read",
      pending: true,
      approved: false,
      enabled: false,
      approvedDescription: null,
    })
    // A changed tool cannot be enabled or run before approval.
    await rejectsWith(
      backend.setMcpToolPolicy("filesystem", "write_file", { enabled: true }),
      "conflict",
    )
    await rejectsWith(
      backend.runMcpTool("filesystem", "write_file", { arguments: { path: "a" } }),
      "conflict",
    )

    // Approval clears pending but does not enable; a second refresh is stable.
    const approved = await backend.approveMcpTools("filesystem", { all: true })
    expect(approved.tools.filter((tool) => tool.pending)).toEqual([])
    expect(approved.tools.find((tool) => tool.name === "write_file")?.enabled).toBe(false)
    const again = await backend.refreshMcpTools("filesystem")
    expect(again.tools.map((tool) => tool.name)).toEqual([
      "read_file",
      "write_file",
      "list_directory",
    ])
    expect(again.tools.every((tool) => !tool.pending)).toBe(true)
    // Approval advances the approved snapshot to the live text/class.
    for (const tool of approved.tools) {
      expect(tool.approvedDescription).toBe(tool.description)
      expect(tool.approvedClassification).toBe(tool.classification)
    }
    expect(approved.tools.find((tool) => tool.name === "list_directory")).toMatchObject({
      approvedDescription: "List a workspace directory.",
      approvedClassification: "read",
    })
  })
})

describe("FakeBackend pause, instructions, rules and handoffs (#73)", () => {
  it("pauses idempotently, refuses prompts while paused and resumes", async () => {
    const backend = fake()
    const session = await backend.createSession({ directory: "/workspace" })
    expect(session.paused).toBe(false)
    expect((await backend.pauseSession(session.id)).paused).toBe(true)
    expect((await backend.pauseSession(session.id)).paused).toBe(true)
    const error = await rejectsWith(backend.prompt(session.id, { text: "hi" }), "conflict")
    expect(error.message).toBe("session is paused")
    expect((await backend.resumeSession(session.id)).paused).toBe(false)
    expect((await backend.prompt(session.id, { text: "hi" })).messageID).toBeTruthy()
    await rejectsWith(backend.pauseSession("gone"), "not_found")
  })

  it("stores per-agent instructions with the 8000-character cap and blank-clears", async () => {
    const backend = fake()
    expect(await backend.getAgentInstructions("build")).toEqual({
      agent: "build",
      instructions: "",
    })
    expect(await backend.putAgentInstructions("build", "Be terse")).toEqual({
      agent: "build",
      instructions: "Be terse",
    })
    expect(await backend.getAgentInstructions("build")).toMatchObject({
      instructions: "Be terse",
    })
    expect(await backend.putAgentInstructions("build", "   ")).toEqual({
      agent: "build",
      instructions: "",
    })
    await rejectsWith(
      backend.putAgentInstructions("build", "x".repeat(8_001)),
      "invalid",
    )
    await rejectsWith(backend.getAgentInstructions(" "), "invalid")
  })

  it("lists same-timestamp rules in allocation order, not lexicographic", async () => {
    const backend = fake()
    for (let index = 0; index < 12; index += 1) {
      await backend.createRule({ actionPattern: { tool: "read" }, mode: "auto" })
    }
    expect((await backend.listRules()).map((rule) => rule.id)).toEqual(
      Array.from({ length: 12 }, (_, index) => `rule_fake_${index + 1}`),
    )
  })

  it("round-trips rules with partial updates and note clearing", async () => {
    const backend = fake()
    const first = await backend.createRule({
      actionPattern: { tool: "send_message" },
      mode: "ask",
      note: "Ask first",
    })
    expect(first).toMatchObject({ id: "rule_fake_1", mode: "ask", createdAt: 1_000 })
    const second = await backend.createRule({
      actionPattern: { tool: "read_file", resource: "src/*" },
      mode: "auto",
    })
    expect(second.id).toBe("rule_fake_2")
    expect((await backend.listRules()).map((rule) => rule.id)).toEqual([
      "rule_fake_1",
      "rule_fake_2",
    ])

    const updated = await backend.updateRule(first.id, { mode: "handoff", note: null })
    expect(updated).toMatchObject({ mode: "handoff" })
    expect(updated.note).toBeUndefined()
    await rejectsWith(backend.updateRule(first.id, {}), "invalid")
    await rejectsWith(backend.updateRule("rule_gone", { mode: "auto" }), "not_found")

    await backend.deleteRule(second.id)
    expect((await backend.listRules()).map((rule) => rule.id)).toEqual(["rule_fake_1"])
    await rejectsWith(backend.deleteRule("rule_gone"), "not_found")
  })

  it("lists seeded handoffs per session and marks them handled", async () => {
    let now = 1_000
    const backend = new FakeBackend({ delayMs: 0, now: () => now })
    const session = await backend.createSession({ directory: "/workspace" })
    backend.seedHandoff(session.id, {
      id: "ho_1",
      sessionID: session.id,
      ruleID: "rule_1",
      tool: "send_message",
      status: "pending",
      detail: { resource: "inbox/1" },
      createdAt: 1_000,
      handledAt: null,
    })
    const handoffs = await backend.listSessionHandoffs(session.id)
    expect(handoffs).toHaveLength(1)
    expect(handoffs[0]?.status).toBe("pending")

    await backend.markHandoffHandled(session.id, "ho_1")
    const after = await backend.listSessionHandoffs(session.id)
    expect(after[0]).toMatchObject({ status: "handled", handledAt: 1_000 })

    // Re-marking a handled handoff is not_found and leaves handledAt alone.
    now = 2_000
    await rejectsWith(backend.markHandoffHandled(session.id, "ho_1"), "not_found")
    expect((await backend.listSessionHandoffs(session.id))[0]?.handledAt).toBe(1_000)

    await rejectsWith(backend.markHandoffHandled(session.id, "ho_gone"), "not_found")
    await rejectsWith(backend.listSessionHandoffs("gone"), "not_found")
  })
})
