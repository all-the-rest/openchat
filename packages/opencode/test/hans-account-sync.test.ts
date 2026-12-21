import { describe, expect, it } from "vitest"
import { HansClient } from "../src/hans-client"
import { runWithHansUser } from "../src/hans-identity"
import {
  deleteHansUser,
  disableHansUser,
  listHansUsers,
  reconcileHansAccounts,
} from "../src/hans-account-sync"

/**
 * Runtime mirror (#205): the adapter lists Hans' sanitized admin rows, maps
 * every store account, and sweeps managed orphans (disable, then delete only
 * without residue). Every admin call runs as the injected sync identity.
 */

const SYNC = "openchat-sync"
const ACCOUNT = { id: "u_alpha12345678", role: "user" as const, disabled: false }

function user(username: string, overrides: Record<string, unknown> = {}) {
  return { username, role: "openchat", externalId: null, disabled: false, ...overrides }
}

function response(status: number, body?: unknown): Response {
  if (body === undefined) return new Response(null, { status })
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

interface Call {
  method: string
  path: string
  headers: Headers
  body?: unknown
}

function client(
  handler: (call: Call) => Response | Promise<Response>,
  calls: Call[] = [],
): HansClient {
  return new HansClient({
    baseUrl: "http://hans.internal:8787",
    username: "service",
    password: "unused-in-sso",
    ssoHeader: "X-OpenChat-User",
    fetchImpl: async (input, init) => {
      const call: Call = {
        method: init?.method ?? "GET",
        path: new URL(input).pathname,
        headers: new Headers(init?.headers),
        ...(init?.body === undefined ? {} : { body: JSON.parse(String(init.body)) }),
      }
      calls.push(call)
      return handler(call)
    },
  })
}

describe("Hans admin user list", () => {
  it("normalizes the sanitized rows, bare or under users", async () => {
    const rows = [user("admin", { role: "admin" }), user("u_alpha12345678")]
    for (const body of [{ users: rows }, rows]) {
      const users = await runWithHansUser(SYNC, () =>
        listHansUsers(client(() => response(200, body))),
      )
      expect(users.map((entry) => entry.username)).toEqual(["admin", "u_alpha12345678"])
    }
  })

  it("fails on an unknown envelope, an invalid row or a duplicate", async () => {
    for (const body of [
      { items: [] },
      { users: [{ username: 7 }] },
      { users: [user("u_alpha12345678"), user("u_alpha12345678")] },
    ]) {
      await expect(
        runWithHansUser(SYNC, () => listHansUsers(client(() => response(200, body)))),
      ).rejects.toMatchObject({ code: "unavailable" })
    }
  })
})

describe("Hans user disable and delete", () => {
  it("disables one user and verifies the answer", async () => {
    const calls: Call[] = []
    const answer = await runWithHansUser(SYNC, () =>
      disableHansUser(
        client(() => response(200, { user: user("u_alpha12345678", { disabled: true }) }), calls),
        "u_alpha12345678",
      ),
    )
    expect(answer.disabled).toBe(true)
    expect(calls[0]?.method).toBe("PATCH")
    expect(calls[0]?.body).toEqual({ disabled: true })
  })

  it("refuses an answer that did not apply the disable", async () => {
    await expect(
      runWithHansUser(SYNC, () =>
        disableHansUser(
          client(() => response(200, { user: user("u_alpha12345678") })),
          "u_alpha12345678",
        ),
      ),
    ).rejects.toMatchObject({ code: "unavailable" })
  })

  it("deletes one user and treats 404 as already gone", async () => {
    const deleted = await runWithHansUser(SYNC, () =>
      deleteHansUser(client(() => response(204)), "u_alpha12345678"),
    )
    expect(deleted).toBe("deleted")
    const missing = await runWithHansUser(SYNC, () =>
      deleteHansUser(client(() => response(404, { message: "not found" })), "u_alpha12345678"),
    )
    expect(missing).toBe("missing")
  })
})

describe("Hans account reconciliation", () => {
  it("creates and repairs store accounts", async () => {
    const calls: Call[] = []
    const accounts = [
      { id: "u_alpha12345678", role: "super-admin" as const, disabled: false },
      { id: "u_beta123456789", role: "user" as const, disabled: true },
    ]
    const summary = await reconcileHansAccounts(
      client((call) => {
        if (call.path === "/api/admin/users" && call.method === "GET") {
          return response(200, { users: [] })
        }
        if (call.method === "POST") {
          const body = call.body as { username: string; role: string; disabled: boolean }
          if (body.username === accounts[0]!.id) {
            return response(201, {
              user: user(body.username, { role: body.role, externalId: body.username }),
            })
          }
          return response(409, { message: "exists" })
        }
        if (call.method === "GET") {
          return response(200, { user: user(accounts[1]!.id) })
        }
        const body = call.body as { disabled: boolean; role: string }
        return response(200, {
          user: user(accounts[1]!.id, {
            externalId: accounts[1]!.id,
            role: body.role,
            disabled: body.disabled,
          }),
        })
      }, calls),
      accounts,
      SYNC,
    )
    expect(summary).toEqual({
      created: 1,
      updated: 1,
      disabled: 0,
      deleted: 0,
      kept: 0,
      failed: 0,
    })
  })

  it("disables an enabled orphan and never deletes it in the same run", async () => {
    const calls: Call[] = []
    const summary = await reconcileHansAccounts(
      client((call) => {
        if (call.method === "GET") return response(200, { users: [user("u_orphan12345678")] })
        return response(200, { user: user("u_orphan12345678", { disabled: true }) })
      }, calls),
      [],
      SYNC,
    )
    expect(summary.disabled).toBe(1)
    expect(summary.deleted).toBe(0)
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(0)
  })

  it("deletes a disabled orphan without residue and counts a 404 as gone", async () => {
    const calls: Call[] = []
    const summary = await reconcileHansAccounts(
      client((call) => {
        if (call.path === "/api/admin/users") {
          return response(200, {
            users: [
              user("u_first123456789", { disabled: true }),
              user("u_second12345678", { disabled: true }),
            ],
          })
        }
        if (call.path === "/api/sessions") return response(200, { data: [] })
        return call.path.includes("u_first") ? response(204) : response(404, { message: "gone" })
      }, calls),
      [],
      SYNC,
    )
    expect(summary.deleted).toBe(2)
    expect(summary.kept).toBe(0)
    // The residue probe runs as the orphan, the admin calls as the sync user.
    const probe = calls.filter((call) => call.path === "/api/sessions")
    expect(probe.map((call) => call.headers.get("x-openchat-user"))).toEqual([
      "u_first123456789",
      "u_second12345678",
    ])
    const admin = calls.filter((call) => call.path !== "/api/sessions")
    expect(admin.every((call) => call.headers.get("x-openchat-user") === SYNC)).toBe(true)
  })

  it("keeps a disabled orphan with sessions or a refused delete", async () => {
    const summary = await reconcileHansAccounts(
      client((call) => {
        if (call.path === "/api/admin/users") {
          return response(200, {
            users: [
              user("u_busy123456789", { disabled: true }),
              user("u_refused12345678", { disabled: true }),
            ],
          })
        }
        if (call.path === "/api/sessions") {
          return response(200, {
            data: call.headers.get("x-openchat-user") === "u_busy123456789" ? [{ id: "s1" }] : [],
          })
        }
        return response(409, { message: "still owns data" })
      }),
      [],
      SYNC,
    )
    expect(summary.kept).toBe(2)
    expect(summary.deleted).toBe(0)
  })

  it("keeps going after one user fails", async () => {
    const summary = await reconcileHansAccounts(
      client((call) => {
        if (call.method === "GET" && call.path === "/api/admin/users") {
          return response(200, { users: [user("u_orphan12345678")] })
        }
        if (call.method === "POST") return response(500, { message: "boom" })
        return response(200, { user: user("u_orphan12345678", { disabled: true }) })
      }),
      [ACCOUNT],
      SYNC,
    )
    expect(summary.failed).toBe(1)
    expect(summary.disabled).toBe(1)
  })

  it("never touches unmanaged users, including a u_-prefixed sync identity", async () => {
    const calls: Call[] = []
    const summary = await reconcileHansAccounts(
      client(
        () =>
          response(200, {
            users: [user("hans"), user("admin"), user("u_sync123456789")],
          }),
        calls,
      ),
      [],
      "u_sync123456789",
    )
    expect(summary).toEqual({
      created: 0,
      updated: 0,
      disabled: 0,
      deleted: 0,
      kept: 0,
      failed: 0,
    })
    expect(calls).toHaveLength(1)
  })
})
