import { describe, expect, it } from "vitest"
import { SESSION_ROW, hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

describe("Hans list entry caps", () => {
  it("caps automation runs at the clamped limit (100)", async () => {
    const rows = Array.from({ length: 150 }, (_, index) => ({
      id: index + 1,
      automationId: "aut-1",
      run: index,
      trigger: "manual",
      action: "prompt",
      startedAt: 1_000,
      finishedAt: 1_100,
      outcome: "ok",
      output: null,
      error: null,
      messageId: null,
    }))
    const { backend } = hansBackend(() => jsonResponse({ data: rows }))
    // Default limit 20, explicit limits clamp into Hans' 1..100 contract.
    expect(await backend.listAutomationRuns("aut-1")).toHaveLength(20)
    expect(await backend.listAutomationRuns("aut-1", 250)).toHaveLength(100)
    expect(await backend.listAutomationRuns("aut-1", 7)).toHaveLength(7)
  })

  it("caps the session list at 1000 rows", async () => {
    const rows = Array.from({ length: 1_001 }, (_, index) => ({
      ...SESSION_ROW,
      id: `s-${index}`,
    }))
    const { backend } = hansBackend(() => jsonResponse({ data: rows }))
    const sessions = await backend.listSessions()
    expect(sessions).toHaveLength(1_000)
    expect(sessions[0]?.id).toBe("s-0")
  })

  it("caps jobs at 200 rows", async () => {
    const rows = Array.from({ length: 250 }, (_, index) => ({
      id: `job-${index}`,
      kind: "shell",
      status: "running",
      sessionId: "s1",
      startedAt: 1_000,
    }))
    const { backend } = hansBackend(() => jsonResponse({ data: rows }))
    expect(await backend.listJobs()).toHaveLength(200)
  })

  it("caps search rows per source at 200 and bounds workspace paths", async () => {
    const longPath = `dir/${"p".repeat(2_000)}`
    const { backend } = hansBackend(() =>
      jsonResponse({
        workspace: [
          { path: longPath, line: 1, snippet: "hit" },
          ...Array.from({ length: 249 }, (_, index) => ({
            path: `f-${index}`,
            line: 2,
            snippet: "hit",
          })),
        ],
        chats: Array.from({ length: 250 }, (_, index) => ({
          sessionId: `s-${index}`,
          messageId: index,
          snippet: "hit",
        })),
        truncated: true,
      }),
    )
    const outcome = await backend.search({
      query: "hit",
      sources: ["workspace", "chats"],
      limit: 500,
    })
    const workspace = outcome.hits.filter((hit) => hit.source === "workspace")
    const chats = outcome.hits.filter((hit) => hit.source === "chats")
    expect(workspace).toHaveLength(200)
    expect(chats).toHaveLength(200)
    expect(workspace[0]?.path?.length).toBe(1_000)
    expect(workspace[0]?.path?.endsWith("…")).toBe(true)
  })

  it("caps apps, skills and the model catalogue at 1000 rows", async () => {
    const servers = Array.from({ length: 1_001 }, (_, index) => ({
      name: `srv-${index}`,
      status: "ready",
    }))
    const skills = Array.from({ length: 1_001 }, (_, index) => ({
      id: `skill-${index}`,
      name: `Skill ${index}`,
    }))
    const apps = hansBackend((call) =>
      call.url.includes("/api/mcp/servers")
        ? jsonResponse({ data: servers, skills })
        : jsonResponse({}),
    )
    const snapshot = await apps.backend.listApps()
    expect(snapshot.servers).toHaveLength(1_000)
    expect(snapshot.skills).toHaveLength(1_000)

    const models = Array.from({ length: 1_001 }, (_, index) => ({
      id: `model-${index}`,
      label: `Model ${index}`,
      providerId: "hans",
      providerName: "Hans",
    }))
    const catalogue = hansBackend(() => jsonResponse({ data: models }))
    expect(await catalogue.backend.listModels()).toHaveLength(1_000)
  })

  // Unit-only pass-through: real Hans inventory entries do not emit
  // `managedBy` yet (hans#80); this pins the bounded adapter
  // behaviour for when they do, not a live Hans payload.
  it("passes the owner marker through bounded, and only when present", async () => {
    const apps = hansBackend((call) =>
      call.url.includes("/api/mcp/servers")
        ? jsonResponse({
            data: [
              { name: "mine", status: "ready", managedBy: "api" },
              { name: "theirs", status: "ready" },
              { name: "loud", status: "ready", managedBy: "x".repeat(80) },
            ],
          })
        : jsonResponse({}),
    )
    const snapshot = await apps.backend.listApps()
    expect(snapshot.servers).toEqual([
      { name: "mine", status: "connected", managedBy: "api" },
      { name: "theirs", status: "connected" },
      { name: "loud", status: "connected", managedBy: `${"x".repeat(40)}…` },
    ])
  })
})

describe("Hans upstream error bounds", () => {
  it("surfaces at most 300 characters of a sanitized upstream message", async () => {
    const long = hansBackend(() =>
      jsonResponse({ message: "x".repeat(1_000) }, 400),
    )
    const longError = await rejectsWith(
      long.backend.createSession({ title: "t", directory: "/" }),
      "invalid",
    )
    expect(longError.message).toHaveLength(300)

    // Sanitize runs before truncation (truncate-first would surface 301
    // chars): the shared codepoint truncator ends the redaction at the bound.
    const secret = hansBackend(() =>
      jsonResponse(
        { message: `${"y".repeat(290)}s3cret-pw${"z".repeat(50)}` },
        400,
      ),
    )
    const secretError = await rejectsWith(
      secret.backend.createSession({ title: "t", directory: "/" }),
      "invalid",
    )
    expect(secretError.message).toHaveLength(300)
    expect(secretError.message).toContain("[redacted")
    expect(secretError.message.endsWith("…")).toBe(true)
    expect(secretError.message).not.toContain("s3cret-pw")

    // Astral characters are never split at the cap (no lone surrogates).
    const astral = hansBackend(() =>
      jsonResponse({ message: `${"x".repeat(299)}😀${"y".repeat(10)}` }, 400),
    )
    const astralError = await rejectsWith(
      astral.backend.createSession({ title: "t", directory: "/" }),
      "invalid",
    )
    expect(Array.from(astralError.message)).toHaveLength(300)
    expect(astralError.message.endsWith("…")).toBe(true)
    expect(astralError.message).not.toContain("😀")
  })

  it("never falls back to an unbounded body-less text() read", async () => {
    let textCalls = 0
    const fakeResponse = {
      ok: false,
      status: 400,
      body: null,
      headers: new Headers(),
      text: async () => {
        textCalls += 1
        return JSON.stringify({ message: "do-not-read-this" })
      },
    }
    const { backend } = hansBackend(
      () => fakeResponse as unknown as Response,
    )
    const error = await rejectsWith(
      backend.createSession({ title: "t", directory: "/" }),
      "invalid",
    )
    expect(error.message).toBe("Hans backend rejected the request")
    expect(textCalls).toBe(0)
  })
})
