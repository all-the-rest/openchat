import { afterEach, describe, expect, it } from "vitest"
import type { MemoryFact } from "@openchat/contracts"
import { runWithHansUser } from "@openchat/opencode"
import { createApp } from "../src/app"
import { createOwnedMemoryStore } from "../src/owner-stores"
import {
  TEST_ADMIN_EMAIL,
  TEST_PASSWORD_HASH,
  json,
  login,
  makeConfig,
  makeServer,
  testAccountStore,
  until,
} from "./helpers"
import {
  MEMBER_EMAIL,
  PASSWORD,
  bucketedEvents,
  cleanupTwoUserHarness,
  envelope,
  headers,
  keepServer,
  nextEvent,
  tempDir,
} from "./two-user-harness"

afterEach(() => cleanupTwoUserHarness())

describe("two-user isolation (#94): stores and streams", () => {
  it("keeps memory per account on the owner routes", async () => {
    const accounts = testAccountStore()
    accounts.createUser({ email: MEMBER_EMAIL, passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const adminID = accounts.findByEmail(TEST_ADMIN_EMAIL)?.id ?? ""
    const memberID = accounts.findByEmail(MEMBER_EMAIL)?.id ?? ""
    const root = tempDir("openchat-two-user-memory-")
    const memory = createOwnedMemoryStore({ rootDir: root, ownerPrincipal: adminID })
    const seed = (principal: string, text: string): MemoryFact =>
      runWithHansUser(principal, () =>
        memory.write([{ kind: "preference", text, topic: "test" }], "agent"),
      )[0]!
    const adminFact = seed(adminID, "admin-only fact")
    seed(memberID, "member-only fact")

    const server = makeServer({
      accountStore: accounts,
      memoryStore: memory,
      env: { WORKSPACE_DIR: tempDir("openchat-two-user-memory-ws-") },
    })
    keepServer(server.app)
    const admin = await login(server)
    const member = await login(server, PASSWORD, MEMBER_EMAIL)
    // Active rows only: a delete keeps a tombstone, so the status is the
    // difference between "still there" and "gone".
    const facts = async (cookie: string): Promise<string[]> =>
      (await json<{ facts: MemoryFact[] }>(
        await server.app.request("/api/memory", { headers: { cookie } }),
      )).facts
        .filter((fact) => fact.status === "active")
        .map((fact) => fact.text)

    expect(await facts(admin)).toEqual(["admin-only fact"])
    expect(await facts(member)).toEqual(["member-only fact"])

    // B cannot edit or delete A's row; a foreign id is a 404 and a no-op delete.
    const patch = await server.app.request(`/api/memory/${adminFact.id}`, {
      method: "PATCH",
      headers: headers(member),
      body: JSON.stringify({ text: "stolen" }),
    })
    expect(patch.status).toBe(404)
    const remove = await server.app.request(`/api/memory/${adminFact.id}`, {
      method: "DELETE",
      headers: headers(member),
      body: JSON.stringify({ reason: "stolen" }),
    })
    expect(remove.status).toBe(200)
    expect(await facts(admin)).toEqual(["admin-only fact"])

    // The owner's own delete does remove a row (the no-op above was B's).
    const second = seed(adminID, "admin-second fact")
    const removeOwn = await server.app.request(`/api/memory/${second.id}`, {
      method: "DELETE",
      headers: headers(admin),
      body: JSON.stringify({ reason: "cleanup" }),
    })
    expect(removeOwn.status).toBe(200)
    expect(await facts(admin)).toEqual(["admin-only fact"])

    // Exports read the caller's store only.
    const exported = async (cookie: string): Promise<string> =>
      (await server.app.request("/api/memory/export", { headers: { cookie } })).text()
    expect(await exported(member)).toContain("member-only fact")
    expect(await exported(member)).not.toContain("admin-only fact")
    expect(await exported(admin)).not.toContain("member-only fact")
  })

  it("never forwards another account's events over SSE", async () => {
    const config = makeConfig({ WORKSPACE_DIR: tempDir("openchat-two-user-events-") })
    const accounts = testAccountStore()
    accounts.createUser({ email: MEMBER_EMAIL, passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const bucketed = bucketedEvents()
    const app = createApp({ config, backend: bucketed.backend, accountStore: accounts })
    keepServer(app)
    const adminCookie = await login({ app, config })
    const memberCookie = await login({ app, config }, PASSWORD, MEMBER_EMAIL)
    const adminID = accounts.findByEmail(TEST_ADMIN_EMAIL)?.id ?? ""
    const memberID = accounts.findByEmail(MEMBER_EMAIL)?.id ?? ""

    const streamA = await app.request("/api/events", { headers: { cookie: adminCookie } })
    const streamB = await app.request("/api/events", { headers: { cookie: memberCookie } })
    const readerA = streamA.body!.getReader()
    const readerB = streamB.body!.getReader()
    try {
      await until(() =>
        bucketed.subscribed.includes(adminID) && bucketed.subscribed.includes(memberID),
      )

      bucketed.push(adminID, envelope("evt_a1"))
      bucketed.push(memberID, envelope("evt_b1"))
      expect((await nextEvent(readerA)).id).toBe("evt_a1")
      // With one shared hub B would have received A's event first.
      expect((await nextEvent(readerB)).id).toBe("evt_b1")

      bucketed.push(adminID, envelope("evt_a2"))
      expect((await nextEvent(readerA)).id).toBe("evt_a2")
    } finally {
      await readerA.cancel()
      await readerB.cancel()
    }
  })
})
