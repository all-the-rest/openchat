import { describe, expect, it } from "vitest"
import { currentHansUser, runWithHansUser } from "../src/hans-identity"
import { hansBackend, jsonResponse } from "./hans-helpers"

describe("Hans installation default adapter", () => {
  it("uses the existing caller identity and confirms the selected model", async () => {
    const { backend, calls } = hansBackend((call) => {
      expect(currentHansUser()).toBe("admin")
      expect(call.headers.get("X-Hans-User")).toBe("admin")
      expect(call.headers.has("Authorization")).toBe(false)
      return jsonResponse({ modelId: call.method === "GET" ? "one" : "two" })
    }, { ssoHeader: "X-Hans-User" })
    expect(await runWithHansUser("admin", () => backend.getAdminDefaultModel())).toEqual({ modelId: "one" })
    expect(await runWithHansUser("admin", () => backend.setAdminDefaultModel("two"))).toEqual({ modelId: "two" })
    expect(calls.map((call) => [call.method, new URL(call.url).pathname, call.body])).toEqual([
      ["GET", "/api/admin/models/default", undefined],
      ["PUT", "/api/admin/models/default", { modelId: "two" }],
    ])
  })
  it("does not report success for a malformed or mismatched response", async () => {
    const { backend } = hansBackend(() => jsonResponse({ modelId: "wrong" }))
    await expect(backend.setAdminDefaultModel("two")).rejects.toThrow("Invalid host default response")
  })
})
