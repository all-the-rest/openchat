import { describe, expect, it } from "vitest"
import type { ToolPart } from "@openchat/contracts"
import { BackendError } from "../src/errors"
import { HansBackend } from "../src/hans"
import {
  AUTH_HEADER,
  SESSION_ROW,
  hansBackend,
  jsonResponse,
} from "./hans-helpers"

function expectError(error: unknown, code: string): BackendError {
  expect(error).toBeInstanceOf(BackendError)
  const backendError = error as BackendError
  expect(backendError.code).toBe(code)
  return backendError
}

async function rejection(promise: Promise<unknown>): Promise<BackendError> {
  try {
    await promise
  } catch (error) {
    return expectError(error, (error as BackendError).code)
  }
  throw new Error("expected promise to reject")
}

describe("HansBackend client", () => {
  it("validates baseUrl and sends Basic auth without leaking the password", async () => {
    for (const baseUrl of [
      "not a url",
      "ftp://hans.internal:8787",
      "http://user:pass@hans.internal:8787",
    ]) {
      expect(
        () =>
          new HansBackend({
            baseUrl,
            username: "svc",
            password: "s3cret-pw",
            workspace: "/workspace",
          }),
      ).toThrow(BackendError)
    }
    const { backend, calls } = hansBackend(() =>
      jsonResponse({ ok: true, version: "0.9.1", sandbox: "landlock", provider: "fake" }),
    )
    expect(await backend.info()).toEqual({
      version: "0.9.1",
      mode: "hans",
      workspace: "/workspace",
    })
    expect(calls[0]?.url).toBe("http://hans.internal:8787/api/health")
    expect(calls[0]?.method).toBe("GET")
    expect(calls[0]?.headers.get("authorization")).toBe(AUTH_HEADER)
    expect(calls[0]?.url).not.toContain("s3cret-pw")
  })

  it("maps auth, missing, invalid, conflict and transport failures", async () => {
    const unauthorized = hansBackend(() =>
      jsonResponse({ _tag: "UnauthorizedError", message: "Authentication required" }, 401),
    )
    const authError = await rejection(unauthorized.backend.listSessions())
    expect(authError.code).toBe("unavailable")
    expect(authError.message).toContain("authentication failed")

    const forbidden = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "nope" }, 403),
    )
    await rejection(forbidden.backend.deleteSession("s1"))

    const missing = hansBackend(() => jsonResponse({ _tag: "NotFoundError" }, 404))
    expect((await rejection(missing.backend.listMessages("gone"))).code).toBe("not_found")

    const invalid = hansBackend(() =>
      jsonResponse({ _tag: "BadRequest", message: "unknown agent: x s3cret-pw" }, 400),
    )
    const invalidError = await rejection(
      invalid.backend.createSession({ title: "x", directory: "/", agent: "x" }),
    )
    expect(invalidError.code).toBe("invalid")
    expect(invalidError.message).toContain("unknown agent: x")
    expect(invalidError.message).not.toContain("s3cret-pw")
    expect(invalidError.message).toContain("[redacted]")

    const conflict = hansBackend(() => jsonResponse({ message: "busy" }, 409))
    expect((await rejection(conflict.backend.renameSession("s1", "t"))).code).toBe("conflict")

    const offline = hansBackend(() => {
      throw new TypeError("fetch failed")
    })
    const offlineError = await rejection(offline.backend.listSessions())
    expect(offlineError.code).toBe("unavailable")
    expect(offlineError.message).toBe("Hans backend unreachable")
  })
})

describe("HansBackend sessions and messages", () => {
  it("lists, creates, renames and deletes sessions", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
        return jsonResponse({
          data: [
            SESSION_ROW,
            { title: "missing id" },
            { ...SESSION_ROW, id: "s2", parentId: undefined, title: "" },
          ],
        })
      }
      if (call.method === "POST") return jsonResponse(SESSION_ROW, 201)
      if (call.method === "PATCH") return jsonResponse({ ...SESSION_ROW, title: "Renamed" })
      return jsonResponse(undefined, 204)
    })
    const listed = await backend.listSessions()
    expect(listed.map((session) => session.id)).toEqual(["s1", "s2"])
    expect(listed[0]).toMatchObject({
      title: "Chat",
      directory: "/workspace",
      created: 1_000,
      updated: 2_000,
      parentID: "parent-1",
    })
    expect(listed[1]?.parentID).toBeUndefined()

    const created = await backend.createSession({
      title: "New",
      directory: "/ignored",
      model: "other-model",
      agent: "build",
    })
    expect(created.id).toBe("s1")
    const createCall = calls.find((call) => call.method === "POST")
    expect(createCall?.url).toBe("http://hans.internal:8787/api/sessions")
    expect(createCall?.body).toEqual({
      title: "New",
      agent: "build",
      model: "other-model",
    })

    expect((await backend.renameSession("s1", "Renamed")).title).toBe("Renamed")
    const patch = calls.find((call) => call.method === "PATCH")
    expect(patch?.url).toBe("http://hans.internal:8787/api/sessions/s1")
    expect(patch?.body).toEqual({ title: "Renamed" })

    await backend.deleteSession("s1")
    const del = calls.find((call) => call.method === "DELETE")
    expect(del?.url).toBe("http://hans.internal:8787/api/sessions/s1")
    expect(callCount(calls, "DELETE")).toBe(1)
  })

  it("normalizes tool pairing, system rows, ui fallback and skipped roles", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        ...SESSION_ROW,
        messages: [
          { id: 1, role: "user", content: "hi", created_at: 1_000 },
          {
            id: 2,
            role: "assistant",
            content: "working",
            tool_calls: [
              { id: "call_1", name: "bash", arguments: { cmd: "ls" } },
              { id: "call_2", name: "read", arguments: { path: "a" } },
            ],
            created_at: 1_100,
          },
          {
            id: 3,
            role: "tool",
            tool_call_id: "call_1",
            name: "bash",
            content: "ok",
            created_at: 1_200,
          },
          {
            id: 4,
            role: "tool",
            tool_call_id: "call_2",
            name: "read",
            content: "Error: boom",
            created_at: 1_300,
          },
          { id: 5, role: "system", content: "sys", created_at: 1_400 },
          { id: 6, role: "ui", content: "  ", created_at: 1_500 },
          { id: 7, role: "ui", content: '{"kind":"card"}', created_at: 1_600 },
          { id: 8, role: "command", content: "/goal", created_at: 1_700 },
          { id: 9, role: "note", content: "n", created_at: 1_800 },
          { id: 10, role: "mystery", content: "?", created_at: 1_900 },
          { id: 11, role: "tool", tool_call_id: "orphan", name: "grep", content: "hit" },
        ],
      }),
    )
    const messages = await backend.listMessages("s1")
    expect(messages.map((message) => [message.id, message.role])).toEqual([
      ["1", "user"],
      ["2", "assistant"],
      ["5", "system"],
      ["7", "assistant"],
    ])
    const assistant = messages[1]
    expect(assistant?.status).toBe("complete")
    expect(assistant?.parts).toHaveLength(4)
    expect(assistant?.parts[0]).toEqual({
      type: "text",
      id: "2_text_0",
      text: "working",
    })
    const firstTool = assistant?.parts[1] as ToolPart
    expect(firstTool).toMatchObject({
      type: "tool",
      id: "call_1",
      callID: "call_1",
      name: "bash",
      status: "success",
      input: '{"cmd":"ls"}',
      output: "ok",
      startedAt: 1_100,
      endedAt: 1_200,
    })
    expect(firstTool.error).toBeUndefined()
    const secondTool = assistant?.parts[2] as ToolPart
    expect(secondTool).toMatchObject({
      type: "tool",
      callID: "call_2",
      status: "error",
      error: "Error: boom",
      endedAt: 1_300,
    })
    expect(secondTool.output).toBeUndefined()
    const orphan = assistant?.parts[3] as ToolPart
    expect(orphan).toMatchObject({
      type: "tool",
      callID: "orphan",
      name: "grep",
      status: "success",
      output: "hit",
    })
  })

  it("prefers the persisted tool ok flag over the content heuristic", async () => {
    const { backend } = hansBackend(() =>
      jsonResponse({
        ...SESSION_ROW,
        messages: [
          {
            id: 1,
            role: "assistant",
            content: "working",
            tool_calls: [
              { id: "call_ok", name: "bash", arguments: {} },
              { id: "call_fail", name: "read", arguments: {} },
            ],
            created_at: 1_000,
          },
          {
            id: 2, role: "tool", tool_call_id: "call_ok", name: "bash",
            content: "Error: literal output", ok: true, created_at: 1_100,
          },
          {
            id: 3, role: "tool", tool_call_id: "call_fail", name: "read",
            content: "denied", ok: false, created_at: 1_200,
          },
          {
            id: 4, role: "tool", tool_call_id: "legacy", name: "grep",
            content: "Error: old", created_at: 1_300,
          },
        ],
      }),
    )
    const parts = (await backend.listMessages("s1"))[0]?.parts.filter(
      (part) => part.type === "tool",
    ) as ToolPart[]
    // ok:true wins over the misleading "Error: " prefix.
    expect(parts[0]).toMatchObject({ status: "success", output: "Error: literal output" })
    expect(parts[0]?.error).toBeUndefined()
    // ok:false wins over content that carries no prefix.
    expect(parts[1]).toMatchObject({ status: "error", error: "denied" })
    expect(parts[1]?.output).toBeUndefined()
    // Legacy row without the flag keeps the heuristic.
    expect(parts[2]).toMatchObject({ status: "error", error: "Error: old" })
  })
})

function callCount(calls: Array<{ method: string }>, method: string): number {
  return calls.filter((call) => call.method === method).length
}
