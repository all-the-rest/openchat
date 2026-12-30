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
})
