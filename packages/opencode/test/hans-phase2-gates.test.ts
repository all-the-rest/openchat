import { describe, expect, it } from "vitest"
import type { FormRequest, PermissionDecision } from "@openchat/contracts"
import { normalizePermissions } from "../src/hans-gates"
import { identitySanitize } from "../src/hans-sanitize"
import { waitFor } from "./hans-helpers"
import {
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
  watchEvents,
} from "./hans-helpers"

describe("Hans phase-2 gates and MCP", () => {
  it("lists permissions, maps decisions, replies to forms and maps 404/409", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/sessions/s1/permissions")) {
        return jsonResponse({
          data: [
            {
              id: "pmr_1",
              tool: "shell",
              detail: { tool: "shell", arguments: { command: "ls" } },
              createdAt: 1,
              expiresAt: 2,
            },
            { id: "pmr_2", tool: "write_file", detail: "Write file", createdAt: 1 },
            { id: "", tool: "bad", detail: "skip" },
          ],
        })
      }
      if (call.method === "POST" && call.url.includes("/permissions/pmr_1/reply")) {
        return jsonResponse({ id: "pmr_1", decision: "allow" })
      }
      if (call.method === "POST" && call.url.includes("/permissions/pmr_2/reply")) {
        return jsonResponse({ id: "pmr_2", decision: "deny" })
      }
      if (call.method === "POST" && call.url.includes("/forms/frm_1/reply")) {
        return jsonResponse({ id: "frm_1", status: "answered" })
      }
      if (call.method === "GET" && call.url.endsWith("/api/sessions/gone/permissions")) {
        return jsonResponse({ _tag: "NotFoundError", message: "Not found" }, 404)
      }
      if (call.method === "POST" && call.url.includes("/forms/settled/reply")) {
        return jsonResponse({ _tag: "Conflict", message: "form already answered" }, 409)
      }
      return jsonResponse({}, 404)
    })
    const permissions = await backend.listPermissions("s1")
    expect(permissions).toEqual([
      {
        id: "pmr_1",
        sessionID: "s1",
        tool: "shell",
        action: '{"tool":"shell","arguments":{"command":"ls"}}',
        resources: [],
        createdAt: 1,
        expiresAt: 2,
      },
      {
        id: "pmr_2",
        sessionID: "s1",
        tool: "write_file",
        action: "Write file",
        resources: [],
        createdAt: 1,
      },
    ])
    expect(await backend.listForms("s1")).toEqual([])

    await backend.replyPermission("s1", "pmr_1", "once")
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/permissions/pmr_1/reply",
    )
    expect(calls.at(-1)?.body).toEqual({ decision: "allow" })
    await backend.replyPermission("s1", "pmr_1", "always")
    // #73: `always` rides the Hans standing-rule coupling (allowAsRule);
    // `once` above must not carry it.
    expect(calls.at(-1)?.body).toEqual({ decision: "allow", allowAsRule: true })
    await backend.replyPermission("s1", "pmr_2", "deny")
    expect(calls.at(-1)?.body).toEqual({ decision: "deny" })
    await rejectsWith(
      backend.replyPermission("s1", "pmr_1", "maybe" as PermissionDecision),
      "invalid",
    )

    await backend.replyForm("s1", "frm_1", { color: "red", tags: ["a", "b"] })
    expect(calls.at(-1)?.url).toBe(
      "http://hans.internal:8787/api/sessions/s1/forms/frm_1/reply",
    )
    expect(calls.at(-1)?.body).toEqual({
      answers: { color: "red", tags: ["a", "b"] },
    })

    await rejectsWith(backend.listPermissions("gone"), "not_found")
    await rejectsWith(backend.replyForm("s1", "settled", {}), "conflict")
  })

  it("maps only finite positive host timestamps onto permission rows", () => {
    const rows = normalizePermissions(
      [
        { id: "ok", tool: "shell", detail: "Run", createdAt: 1_700_000_000_000, expiresAt: 1_700_000_060_000 },
        { id: "zero", tool: "shell", detail: "Run", createdAt: 0, expiresAt: 0 },
        { id: "negative", tool: "shell", detail: "Run", createdAt: -1, expiresAt: -2 },
        { id: "not-number", tool: "shell", detail: "Run", createdAt: "1", expiresAt: null },
        { id: "non-finite", tool: "shell", detail: "Run", createdAt: Number.NaN, expiresAt: Number.POSITIVE_INFINITY },
        { id: "partial", tool: "shell", detail: "Run", expiresAt: 1 },
        { id: "none", tool: "shell", detail: "Run" },
      ],
      "s1",
      identitySanitize,
    )
    const base = { sessionID: "s1", tool: "shell", action: "Run", resources: [] }
    expect(rows).toStrictEqual([
      { ...base, id: "ok", createdAt: 1_700_000_000_000, expiresAt: 1_700_000_060_000 },
      { ...base, id: "zero" },
      { ...base, id: "negative" },
      { ...base, id: "not-number" },
      { ...base, id: "non-finite" },
      { ...base, id: "partial", expiresAt: 1 },
      { ...base, id: "none" },
    ])
  })

  it("maps the MCP inventory, keeps permission rows and gates admin toggles", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.method === "GET" && call.url.endsWith("/api/mcp/servers")) {
        return jsonResponse({
          data: [
            {
              name: "git",
              status: "ready",
              disabled: false,
              protocolVersion: "1",
              eventsCapable: true,
              tools: [{ name: "status", description: "x" }],
              agents: ["build"],
            },
            { name: "off", status: "ready", disabled: true, tools: [], agents: [] },
            { name: "secret", status: "permission", disabled: false, tools: [], agents: [] },
            { name: "bad", status: "failed", disabled: false, error: "boom", tools: [], agents: [] },
            { name: "weird", status: "mystery", disabled: false, tools: [], agents: [] },
          ],
          skills: [],
        })
      }
      if (call.method === "POST" && call.url.endsWith("/connect")) {
        return jsonResponse({ server: "git" })
      }
      if (call.method === "POST" && call.url.endsWith("/disconnect")) {
        return jsonResponse({ server: "off" })
      }
      return jsonResponse({}, 404)
    })
    const apps = await backend.listApps()
    expect(apps).toEqual({
      servers: [
        { name: "git", status: "connected" },
        { name: "off", status: "disabled" },
        { name: "secret", status: "disabled" },
        { name: "bad", status: "failed", error: "boom" },
      ],
      skills: [],
    })
    await backend.connectApp("git")
    expect(calls.at(-1)?.method).toBe("POST")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/mcp/servers/git/connect")
    await backend.disconnectApp("off")
    expect(calls.at(-1)?.url).toBe("http://hans.internal:8787/api/mcp/servers/off/disconnect")
    await rejectsWith(backend.connectApp("  "), "invalid")

    const denied = hansBackend(() =>
      jsonResponse({ _tag: "ForbiddenError", message: "admin role required" }, 403),
    )
    const connectError = await rejectsWith(denied.backend.connectApp("git"), "unsupported")
    expect(connectError.message).toBe(
      "Hans MCP toggles require an admin service user (hans#58)",
    )
    await rejectsWith(denied.backend.disconnectApp("git"), "unsupported")
  })
})

describe("Hans gate turn frames and local replies", () => {
  it("translates gate frames into sanitized permission and form events", async () => {
    const { backend } = hansBackend(() =>
      sseResponse([
        { type: "user", message: { id: 1, role: "user", content: "hi" } },
        {
          type: "permission_asked",
          sessionId: "s1",
          requestId: "pmr-s3cret-pw",
          tool: "shell s3cret-pw",
          detail: { command: "echo s3cret-pw" },
        },
        {
          type: "permission_asked",
          sessionId: "s1",
          requestId: "pmr_2",
          tool: "read_file",
        },
        {
          type: "permission_replied",
          sessionId: "s1",
          requestId: "pmr-s3cret-pw",
          tool: "shell",
          decision: "allow",
        },
        {
          type: "form_asked",
          sessionId: "s1",
          formId: "frm-s3cret-pw",
          question: "Pick s3cret-pw",
          fields: [
            {
              id: "color",
              label: "Color s3cret-pw",
              type: "select",
              options: ["red", "s3cret-pw"],
              required: true,
            },
            { id: "note", label: "Note", type: "text", required: false },
            { id: "tags", label: "Tags", type: "multi", options: ["a", "b"] },
          ],
        },
        {
          type: "form_replied",
          sessionId: "s1",
          formId: "frm-s3cret-pw",
          decision: "answered",
        },
        { type: "done" },
      ]),
    )
    const watcher = watchEvents(backend)
    try {
      expect(await backend.prompt("s1", { text: "hi" })).toEqual({ messageID: "1" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "session.execution.succeeded"),
        "gate frames succeeded",
      )
      const asked = watcher.events.filter((event) => event.type === "permission.asked")
      expect(asked).toHaveLength(2)
      expect(asked[0]?.data).toEqual({
        sessionID: "s1",
        id: "pmr-[redacted]",
        tool: "shell [redacted]",
        action: '{"command":"echo [redacted]"}',
        resources: [],
      })
      expect(asked[1]?.data).toMatchObject({
        id: "pmr_2",
        tool: "read_file",
        action: "read_file",
        resources: [],
      })
      const replied = watcher.events.find((event) => event.type === "permission.replied")
      expect(replied?.data).toEqual({
        sessionID: "s1",
        requestID: "pmr-[redacted]",
        decision: "once",
      })
      const created = watcher.events.find((event) => event.type === "form.created")
      expect(created?.data.sessionID).toBe("s1")
      expect(created?.data.form as FormRequest).toEqual({
        id: "frm-[redacted]",
        sessionID: "s1",
        title: "Pick [redacted]",
        fields: [
          {
            key: "color",
            type: "string",
            title: "Color [redacted]",
            required: true,
            options: [
              { value: "red", label: "red" },
              { value: "[redacted]", label: "[redacted]" },
            ],
          },
          { key: "note", type: "string", title: "Note" },
          {
            key: "tags",
            type: "multiselect",
            title: "Tags",
            options: [
              { value: "a", label: "a" },
              { value: "b", label: "b" },
            ],
          },
        ],
      })
      const formReplied = watcher.events.find((event) => event.type === "form.replied")
      expect(formReplied?.data).toEqual({
        sessionID: "s1",
        id: "frm-[redacted]",
        decision: "answered",
      })
    } finally {
      watcher.stop()
    }
  })

  it("emits replied events locally after successful replies", async () => {
    const { backend } = hansBackend((call) => {
      if (call.method === "POST" && call.url.includes("/permissions/pmr-s3cret-pw/reply")) {
        return jsonResponse({ id: "pmr-s3cret-pw", decision: "deny" })
      }
      if (call.method === "POST" && call.url.includes("/forms/frm-s3cret-pw/reply")) {
        return jsonResponse({ id: "frm-s3cret-pw", status: "answered" })
      }
      return jsonResponse({}, 404)
    })
    const watcher = watchEvents(backend)
    try {
      await backend.replyPermission("s1", "pmr-s3cret-pw", "deny")
      await backend.replyForm("s1", "frm-s3cret-pw", { color: "red" })
      await waitFor(
        () => watcher.events.some((event) => event.type === "form.replied"),
        "local form reply event",
      )
      expect(
        watcher.events.find((event) => event.type === "permission.replied")?.data,
      ).toEqual({
        sessionID: "s1",
        requestID: "pmr-[redacted]",
        decision: "deny",
      })
      expect(watcher.events.find((event) => event.type === "form.replied")?.data).toEqual({
        sessionID: "s1",
        id: "frm-[redacted]",
        answer: { color: "red" },
      })
    } finally {
      watcher.stop()
    }
  })
})
