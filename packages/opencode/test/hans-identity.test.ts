import { describe, expect, it } from "vitest"
import { HansClient } from "../src/hans-client"
import { currentHansUser, runWithHansUser } from "../src/hans-identity"

function client(calls: Headers[], ssoHeader?: string): HansClient {
  return new HansClient({
    baseUrl: "http://hans.internal:8787",
    username: "svc",
    password: "s3cret-pw",
    ssoHeader,
    fetchImpl: async (_input, init) => {
      calls.push(new Headers(init?.headers))
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
}

describe("Hans per-request identity (#99)", () => {
  it("sends the forwarded user instead of Basic inside a request context", async () => {
    const calls: Headers[] = []
    await runWithHansUser("alice", () => client(calls, "X-OpenChat-User").requestJson("GET", "/api/sessions"))
    expect(calls[0]?.get("x-openchat-user")).toBe("alice")
    expect(calls[0]?.get("authorization")).toBeNull()
  })

  it("fails closed without a context when forwarding is on (no service fallback)", async () => {
    const calls: Headers[] = []
    await expect(
      client(calls, "X-OpenChat-User").requestJson("GET", "/api/sessions"),
    ).rejects.toMatchObject({ code: "unavailable" })
    expect(calls).toHaveLength(0)
  })

  it("keeps the service credential without a context when forwarding is off", async () => {
    const calls: Headers[] = []
    await client(calls).requestJson("GET", "/api/sessions")
    expect(calls[0]?.get("x-openchat-user")).toBeNull()
    expect(calls[0]?.get("authorization")).toMatch(/^Basic /)
  })

  it("never forwards identity when SSO forwarding is off", async () => {
    const calls: Headers[] = []
    await runWithHansUser("alice", () => client(calls).requestJson("GET", "/api/sessions"))
    expect(calls[0]?.get("x-openchat-user")).toBeNull()
    expect(calls[0]?.get("authorization")).toMatch(/^Basic /)
  })

  it("keeps concurrent request identities apart", async () => {
    const calls: Headers[] = []
    const hans = client(calls, "X-OpenChat-User")
    const call = (user: string) =>
      runWithHansUser(user, async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
        await hans.requestJson("GET", "/api/sessions")
      })
    await Promise.all([call("alice"), call("bob")])
    expect(calls.map((headers) => headers.get("x-openchat-user"))).toEqual(["alice", "bob"])
    expect(calls.every((headers) => headers.get("authorization") === null)).toBe(true)
  })

  it("scopes identity to the context and restores the outer one", () => {
    expect(currentHansUser()).toBeUndefined()
    runWithHansUser("outer", () => {
      expect(currentHansUser()).toBe("outer")
      runWithHansUser("inner", () => expect(currentHansUser()).toBe("inner"))
      expect(currentHansUser()).toBe("outer")
    })
    expect(currentHansUser()).toBeUndefined()
  })
})
