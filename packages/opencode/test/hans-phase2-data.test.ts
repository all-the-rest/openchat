import { describe, expect, it } from "vitest"
import { WorktreeDirtyError } from "../src/worktree-errors"
import {
  hansBackend,
  jsonResponse,
  rejectsWith,
} from "./hans-helpers"

describe("Hans phase-2 jobs, worktrees and search", () => {
  it("maps jobs, worktrees and search responses", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/jobs?limit=200")) {
        return jsonResponse({
          data: [
            {
              id: "job_2",
              kind: "subagent",
              sessionId: "s1",
              label: "Build agent",
              status: "running",
              startedAt: 1_000,
              endedAt: null,
            },
            {
              id: "job_1",
              kind: "shell",
              sessionId: null,
              label: "ls",
              status: "finished",
              startedAt: 900,
              endedAt: 1_500,
            },
            {
              id: "job_3",
              kind: "turn",
              sessionId: "s1",
              label: "turn",
              status: "failed",
              startedAt: 800,
              endedAt: 900,
            },
            {
              id: "job_4",
              kind: "image",
              sessionId: "s2",
              label: "",
              status: "failed",
              startedAt: 700,
              endedAt: 750,
            },
          ],
        })
      }
      if (call.method === "GET" && call.url.endsWith("/api/worktrees")) {
        return jsonResponse({
          data: [
            { path: ".", branch: null, head: "abc", detached: false },
            { path: ".worktrees/feat/x", branch: "feat/x", head: "def", detached: false },
            { path: "", branch: "bad" },
          ],
        })
      }
      if (call.method === "POST" && call.url.endsWith("/api/worktrees")) {
        return jsonResponse(
          { path: ".worktrees/feat/y", branch: "feat/y", head: "123", detached: false },
          201,
        )
      }
      if (call.method === "DELETE" && call.url.includes("/api/worktrees?")) {
        return jsonResponse({ removed: true, path: ".worktrees/feat/x" })
      }
      if (call.method === "POST" && call.url.endsWith("/api/search")) {
        return jsonResponse({
          workspace: [
            { path: "docs/a.md", line: 3, snippet: "alpha line" },
            { path: "docs/a.md", line: 9, snippet: "alpha again" },
          ],
          chats: [
            { sessionId: "s1", messageId: 42, role: "assistant", snippet: "alpha chat" },
          ],
          truncated: false,
        })
      }
      return jsonResponse({}, 404)
    })

    expect(await backend.listJobs()).toEqual([
      {
        id: "job_2",
        sessionID: "s1",
        // Hans records the subagent job against the child session itself.
        childSessionID: "s1",
        kind: "subagent",
        status: "running",
        title: "Build agent",
        started: 1_000,
      },
      {
        id: "job_1",
        sessionID: "",
        kind: "shell",
        status: "completed",
        title: "ls",
        started: 900,
        finished: 1_500,
      },
      {
        id: "job_4",
        sessionID: "s2",
        kind: "image",
        status: "error",
        started: 700,
        finished: 750,
      },
    ])

    expect(await backend.listWorktrees()).toEqual([
      { directory: "/workspace" },
      { directory: "/workspace/.worktrees/feat/x", branch: "feat/x" },
    ])
    expect(
      await backend.createWorktree({ branch: "feat/y", from: "main" }),
    ).toEqual({ directory: "/workspace/.worktrees/feat/y", branch: "feat/y" })
    const createCall = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/api/worktrees"),
    )
    expect(createCall?.body).toEqual({ branch: "feat/y", from: "main" })
    const unsupported = await rejectsWith(
      backend.createWorktree({ branch: "feat/z", name: "Z" }),
      "unsupported",
    )
    expect(unsupported.message).toContain("hans#59")

    await backend.removeWorktree("/workspace/.worktrees/feat/x", false)
    expect(calls.at(-1)?.method).toBe("DELETE")
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/worktrees?directory=.worktrees%2Ffeat%2Fx&force=false",
    )
    await backend.removeWorktree("/workspace/.worktrees/feat/x", true)
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/worktrees?directory=.worktrees%2Ffeat%2Fx&force=true",
    )

    const outcome = await backend.search({
      query: "alpha",
      sources: ["chats", "workspace", "web", "apps"],
      limit: 5,
    })
    const searchCall = calls.find(
      (call) => call.method === "POST" && call.url.endsWith("/api/search"),
    )
    expect(searchCall?.body).toEqual({
      query: "alpha",
      limit: 5,
      sources: ["chats", "workspace"],
    })
    expect(outcome).toEqual({
      available: ["chats", "workspace"],
      failed: [],
      hits: [
        {
          source: "workspace",
          id: "file-docs/a.md:3",
          title: "docs/a.md",
          path: "docs/a.md",
          snippet: "alpha line",
        },
        {
          source: "workspace",
          id: "file-docs/a.md:9",
          title: "docs/a.md",
          path: "docs/a.md",
          snippet: "alpha again",
        },
        {
          source: "chats",
          id: "chat-s1-42-0",
          title: "s1",
          sessionID: "s1",
          messageID: "42",
          snippet: "alpha chat",
        },
      ],
    })

    const webOnly = await backend.search({ query: "alpha", sources: ["web"], limit: 2 })
    expect(
      (calls.at(-1)?.body as { sources: string[] }).sources,
    ).toEqual([])
    expect(webOnly.available).toEqual(["chats", "workspace"])
  })

  it("maps a dirty worktree conflict to WorktreeDirtyError only without force", async () => {
    const dirty = hansBackend((call) =>
      call.method === "DELETE"
        ? jsonResponse({ _tag: "Conflict", message: "worktree has uncommitted changes" }, 409)
        : jsonResponse({}, 404),
    )
    const error = await dirty.backend
      .removeWorktree("/workspace/.worktrees/x", false)
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WorktreeDirtyError)
    const forced = await rejectsWith(
      dirty.backend.removeWorktree("/workspace/.worktrees/x", true),
      "conflict",
    )
    expect(forced).not.toBeInstanceOf(WorktreeDirtyError)
  })
})

describe("Hans phase-2 providers", () => {
  it("maps admin provider status, returns [] on 403 and updates keys", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/admin/providers/status")) {
        return jsonResponse({
          models: [
            {
              id: "m1",
              label: "Model One",
              kind: "openai",
              hasApiKey: false,
              configured: false,
              default: true,
            },
            {
              id: "m2",
              label: "",
              kind: "fake",
              hasApiKey: false,
              configured: true,
              default: false,
            },
          ],
        })
      }
      if (call.method === "PUT" && call.url.endsWith("/api/admin/providers/m1/key")) {
        return jsonResponse({ id: "m1", configured: true })
      }
      return jsonResponse({}, 404)
    })
    const providers = await backend.listProviders()
    expect(providers).toHaveLength(2)
    expect(providers[0]).toMatchObject({
      id: "m1",
      name: "Model One",
      connected: false,
      connections: [],
    })
    expect(providers[0]?.methods[0]).toMatchObject({
      id: "key",
      type: "key",
      label: "API key",
    })
    expect(providers[0]?.methods[0]?.form[0]).toMatchObject({
      key: "apiKey",
      secret: true,
      required: true,
      type: "string",
    })
    expect(providers[1]).toMatchObject({
      id: "m2",
      name: "m2",
      connected: true,
    })

    await backend.connectProviderKey({
      providerID: "m1",
      methodID: "key",
      key: "sk-test",
    })
    const put = calls.at(-1)
    expect(put?.method).toBe("PUT")
    expect(put?.url).toBe("http://hans.internal:8787/api/admin/providers/m1/key")
    expect(put?.body).toEqual({ apiKey: "sk-test" })
    await rejectsWith(
      backend.connectProviderKey({ providerID: "m1", methodID: "bogus", key: "k" }),
      "invalid",
    )

    const denied = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    expect(await denied.backend.listProviders()).toEqual([])
    const keyError = await rejectsWith(
      denied.backend.connectProviderKey({ providerID: "m1", key: "k" }),
      "unsupported",
    )
    expect(keyError.message).toContain("hans#60")

    const locked = hansBackend(() =>
      jsonResponse({ message: "provider key is managed by the environment" }, 409),
    )
    await rejectsWith(
      locked.backend.connectProviderKey({ providerID: "m1", key: "k" }),
      "conflict",
    )
  })
})

describe("Hans phase-2 sanitization", () => {
  it("sanitizes Hans-controlled fields across every phase-2 surface", async () => {
    const secret = "s3cret-pw"
    const { backend } = hansBackend((call) => {
      const url = call.url
      if (url.endsWith("/api/models")) {
        return jsonResponse({
          data: [
            {
              id: `m-${secret}`,
              label: `Label ${secret}`,
              providerId: `p-${secret}`,
              providerName: `n-${secret}`,
              default: true,
            },
          ],
          default: `m-${secret}`,
        })
      }
      if (url.endsWith("/permissions")) {
        return jsonResponse({
          data: [
            { id: `pmr-${secret}`, tool: `tool ${secret}`, detail: `run ${secret}` },
          ],
        })
      }
      if (url.endsWith("/api/mcp/servers")) {
        return jsonResponse({
          data: [
            {
              name: `srv ${secret}`,
              status: "failed",
              disabled: false,
              error: `err ${secret}`,
            },
          ],
        })
      }
      if (url.includes("/api/jobs")) {
        return jsonResponse({
          data: [
            {
              id: `job-${secret}`,
              kind: "shell",
              sessionId: `s-${secret}`,
              label: `job ${secret}`,
              status: "finished",
              startedAt: 1,
            },
          ],
        })
      }
      if (url.endsWith("/api/worktrees") && call.method === "GET") {
        return jsonResponse({
          data: [{ path: `.worktrees/${secret}`, branch: `br-${secret}` }],
        })
      }
      if (url.endsWith("/api/search")) {
        return jsonResponse({
          workspace: [{ path: `p-${secret}.md`, line: 1, snippet: `s ${secret}` }],
          chats: [{ sessionId: `src-${secret}`, messageId: 1, snippet: `c ${secret}` }],
        })
      }
      if (url.endsWith("/api/admin/providers/status")) {
        return jsonResponse({
          models: [{ id: `prov-${secret}`, label: `Provider ${secret}`, configured: true }],
        })
      }
      return jsonResponse({}, 404)
    })
    const results = [
      await backend.listModels(),
      await backend.listPermissions("s1"),
      await backend.listApps(),
      await backend.listJobs(),
      await backend.listWorktrees(),
      await backend.search({ query: "q", sources: ["chats", "workspace"], limit: 5 }),
      await backend.listProviders(),
    ]
    const text = JSON.stringify(results)
    expect(text).not.toContain(secret)
    expect(text).toContain("[redacted]")
  })
})
