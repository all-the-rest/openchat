import { describe, expect, it } from "vitest"
import { HansClient } from "../src/hans-client"
import { provisionHansAccount } from "../src/hans-user-admin"

const ACCOUNT = { id: "u_1234567890123456", role: "super-admin" as const, disabled: false }
const USER = {
  username: ACCOUNT.id,
  role: "admin",
  externalId: ACCOUNT.id,
  disabled: false,
}

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function client(
  handler: (path: string, init?: RequestInit) => Response | Promise<Response>,
  calls: Array<{ path: string; init?: RequestInit }> = [],
): HansClient {
  return new HansClient({
    baseUrl: "http://hans.internal:8787",
    username: "service",
    password: "unused-in-sso",
    ssoHeader: "X-OpenChat-User",
    fetchImpl: async (input, init) => {
      calls.push({ path: new URL(input).pathname, init })
      return handler(new URL(input).pathname, init)
    },
  })
}

describe("Hans 0.14 account provisioning", () => {
  it("creates an idempotently mapped user without sending a password", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = []
    await provisionHansAccount(
      client(() => response(201, { user: USER, created: true }), calls),
      ACCOUNT,
      "u_superadmin123456",
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]?.path).toBe("/api/admin/users")
    const headers = new Headers(calls[0]?.init?.headers)
    expect(headers.get("x-openchat-user")).toBe("u_superadmin123456")
    expect(headers.get("authorization")).toBeNull()
    const body = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>
    expect(body).toEqual({
      username: ACCOUNT.id,
      externalId: ACCOUNT.id,
      role: "admin",
      disabled: false,
    })
    expect(body).not.toHaveProperty("password")
  })

  it("repairs a seed-created username with no external id after 409", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = []
    const seeded = { ...USER, externalId: null, role: "openchat" }
    const patched = { ...seeded, externalId: ACCOUNT.id }
    await provisionHansAccount(
      client((path) => {
        if (path === "/api/admin/users") return response(409, { message: "user already exists" })
        if (path.endsWith(`/${ACCOUNT.id}`) && !calls.some((call) => call.init?.method === "PATCH")) {
          return response(200, { user: seeded })
        }
        return response(200, { user: patched })
      }, calls),
      { ...ACCOUNT, role: "user" },
      "u_superadmin123456",
    )
    expect(calls.map((call) => call.init?.method ?? "GET")).toEqual(["POST", "GET", "PATCH"])
    expect(JSON.parse(String(calls[2]?.init?.body))).toEqual({
      externalId: ACCOUNT.id,
      role: "openchat",
      disabled: false,
    })
  })

  it("maps disabled accounts and refuses an external id owned by a different principal", async () => {
    const calls: Array<{ path: string; init?: RequestInit }> = []
    const disabled = { ...USER, role: "openchat", disabled: true }
    await provisionHansAccount(
      client((path) => {
        if (path === "/api/admin/users") return response(201, { user: disabled })
        return response(404, { message: "not found" })
      }, calls),
      { id: ACCOUNT.id, role: "user", disabled: true },
      "u_superadmin123456",
    )

    await expect(
      provisionHansAccount(
        client(() => response(201, { user: { ...USER, externalId: "another-account" } })),
        ACCOUNT,
        "u_superadmin123456",
      ),
    ).rejects.toMatchObject({ code: "conflict" })
  })

  it("fails closed when the Hans administrator identity is rejected", async () => {
    await expect(
      provisionHansAccount(
        client(() => response(403, { _tag: "ForbiddenError", message: "admin role required" })),
        ACCOUNT,
        "u_regularuser123456",
      ),
    ).rejects.toMatchObject({ code: "unavailable" })
  })
})
