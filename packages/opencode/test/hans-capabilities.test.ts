import { describe, expect, it } from "vitest"
import { runWithHansUser } from "../src/hans-identity"
import { translateHansGlobalEvent } from "../src/hans-global-translate"
import { hansBackend, jsonResponse, rejectsWith } from "./hans-helpers"

const skill = { id: "skill:release", name: "Release", description: "Release checks", exposure: "onDemand", revision: 1 }
const supported = { version: 1, nativeOnly: true, encryption: true, models: [{ id: "native", supported: true }, { id: "delegated", supported: false }],
  defaultModelSupported: true, catalog: [{ metadata: skill, defaultOverride: null }] }
const create = { version: 1 as const, activate: [skill.id], suppress: [] }
const created = { id: "ses_1", title: "Test", capabilities: { version: 1, revision: 1 } }
const session = { version: 1, supported: true, mode: "native", activationIsIntent: true, revision: 2,
  selection: { workspaceRoot: ".", initialActive: [], initialAdvertised: [], overrides: { [skill.id]: false, "skill:secret": true } },
  catalog: [{ metadata: skill, active: false, advertised: false }] }

describe("Hans capability contract v1", () => {
  it("uses the caller identity and host-confirmed commit on atomic create, read, and CAS", async () => {
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/capabilities")) return jsonResponse(supported)
      if (call.method === "POST") return jsonResponse(created)
      if (call.method === "PATCH") return jsonResponse({ capabilities: { version: 1, revision: 2 } })
      return jsonResponse(session)
    }, { ssoHeader: "X-Hans-User" })
    try {
      await runWithHansUser("alice", async () => {
        expect((await backend.capabilities.registry()).scope).toBe("owner")
        expect((await backend.createSession({ title: "Test", directory: "/untrusted/not-forwarded", model: "native", capabilities: create })).capabilities).toEqual({ version: 1, revision: 1 })
        expect(await backend.capabilities.patch("ses_1", { version: 1, expectedRevision: 1, activate: [], suppress: [skill.id] })).toEqual({ version: 1, revision: 2 })
        const view = await backend.capabilities.session("ses_1")
        expect(view.catalog).toEqual([{ metadata: skill, active: false, advertised: false, override: "suppress" }])
        expect(JSON.stringify(view)).not.toContain("skill:secret")
      })
      expect(calls.every((call) => call.headers.get("x-hans-user") === "alice" && !call.headers.has("authorization"))).toBe(true)
      expect(calls.find((call) => call.method === "POST")?.body).toEqual({ title: "Test", model: "native", capabilities: { ...create, workspaceRoot: "." } })
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ capabilities: { version: 1, expectedRevision: 1, activate: [], suppress: [skill.id] } })
    } finally { backend.dispose() }
  })

  it("does not create legacy sessions on older hosts or delegated models", async () => {
    for (const [status, registry, model] of [[404, {}, "native"], [405, {}, "native"], [200, supported, "delegated"]] as const) {
      const { backend, calls } = hansBackend(() => jsonResponse(registry, status))
      try {
        await rejectsWith(backend.createSession({ directory: "/workspace", model, capabilities: create }), "unsupported")
        expect(calls.map((call) => call.method)).toEqual(["GET"])
      } finally { backend.dispose() }
    }
  })

  it("legacy initialization is explicit, stale writes and private reads fail, and malformed ack fails closed", async () => {
    let patch = 0
    const { backend, calls } = hansBackend((call) => {
      if (call.url.endsWith("/api/capabilities")) return jsonResponse(supported)
      if (call.method === "PATCH") return patch++ === 0 ? jsonResponse({ capabilities: { version: 1, revision: 1 } }) : jsonResponse({}, 409)
      if (call.method === "POST") return jsonResponse({ id: "legacy" })
      return jsonResponse({}, 403)
    })
    try {
      await backend.capabilities.patch("legacy", { version: 1, expectedRevision: null, activate: [], suppress: [] })
      expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ capabilities: { version: 1, expectedRevision: null, activate: [], suppress: [], workspaceRoot: "." } })
      await rejectsWith(backend.capabilities.patch("legacy", { version: 1, expectedRevision: 1, activate: [], suppress: [] }), "conflict")
      await rejectsWith(backend.capabilities.session("other"), "not_found")
      await rejectsWith(backend.createSession({ directory: "/workspace", capabilities: create }), "unavailable")
      const before = calls.length
      await rejectsWith(backend.capabilities.patch("..", { version: 1, expectedRevision: 1, activate: [], suppress: [] }), "invalid")
      expect(calls.length).toBe(before)
    } finally { backend.dispose() }
  })

  it("never exposes extra catalogue fields or a secret-bearing stable identifier", async () => {
    const { backend } = hansBackend(() => jsonResponse({ ...supported, catalog: [{ metadata: { ...skill, description: "s3cret-pw", body: "HIDDEN_BODY" }, defaultOverride: null, schema: "HIDDEN_SCHEMA" }] }))
    try {
      const wire = JSON.stringify(await backend.capabilities.registry())
      expect(wire).not.toContain("s3cret-pw")
      expect(wire).not.toContain("HIDDEN_BODY")
      expect(wire).not.toContain("HIDDEN_SCHEMA")
    } finally { backend.dispose() }
  })

  it("forwards a metadata-only session revision signal", () => {
    const event = translateHansGlobalEvent({ type: "session.updated", data: {
      sessionId: "ses1", fields: ["capabilities", "secret"], capabilityRevision: 4, secret: "hidden", selection: "hidden",
    } }, (value) => value)
    expect(event).toEqual({ type: "session.updated", data: { sessionID: "ses1", fields: ["capabilities"], capabilityRevision: 4 } })
  })
})
