import { describe, expect, it } from "vitest"
import { HansBackend } from "../src/hans"
import { runWithHansUser } from "../src/hans-identity"
import { jsonResponse } from "./hans-helpers"

describe("attention owner inventory", () => {
  it("excludes readable shared rows and missing owner metadata in Basic and SSO modes", async () => {
    const rows = { data: [{ id: "mine", username: "svc" }, { id: "member", username: "u_member" }, { id: "unknown" }] }
    const options = { baseUrl: "http://hans.internal:8787", username: "svc", password: "synthetic", workspace: "/workspace", fetchImpl: async () => jsonResponse(rows) }
    const basic = new HansBackend(options)
    expect(await basic.listOwnedSessionIDs()).toEqual(["mine"])
    const sso = new HansBackend({ ...options, ssoHeader: "X-OpenChat-User" })
    expect(await runWithHansUser("u_member", () => sso.listOwnedSessionIDs())).toEqual(["member"])
    expect(await sso.listOwnedSessionIDs()).toEqual([])
  })
  it("requires complete well-formed inventory for destructive callers without changing attention behavior", async () => {
    const options = { baseUrl: "http://hans.internal:8787", username: "svc", password: "synthetic", workspace: "/workspace" }
    const rows = [{ id: "mine", username: "svc" }, { id: "foreign", username: "other" }]
    const backend = (data: unknown[]) => new HansBackend({ ...options, fetchImpl: async () => jsonResponse({ data }) })
    expect(await backend(rows).listOwnedSessionIDs({ requireComplete: true })).toEqual(["mine"])
    for (const bad of [
      [...rows, { id: "unknown" }], [...rows, { id: "", username: "svc" }], [...rows, rows[0]],
      Array.from({ length: 1000 }, (_, i) => ({ id: `row-${i}`, username: "svc" })),
      Array.from({ length: 1001 }, (_, i) => ({ id: `row-${i}`, username: "svc" })),
    ]) {
      await expect(backend(bad).listOwnedSessionIDs({ requireComplete: true })).rejects.toMatchObject({ code: "unavailable" })
    }
    expect(await backend([...rows, { id: "unknown" }]).listOwnedSessionIDs()).toEqual(["mine"])
    const sso = new HansBackend({ ...options, ssoHeader: "X-OpenChat-User", fetchImpl: async () => jsonResponse({ data: rows }) })
    await expect(sso.listOwnedSessionIDs({ requireComplete: true })).rejects.toMatchObject({ code: "unavailable" })
    expect(await runWithHansUser("other", () => sso.listOwnedSessionIDs({ requireComplete: true }))).toEqual(["foreign"])
  })
})
