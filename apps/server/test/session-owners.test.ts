import { describe, expect, it } from "vitest"

import { SessionOwners } from "../src/session-owners"

describe("SessionOwners", () => {
  it("records, reads, forgets and clears ownership", () => {
    const owners = new SessionOwners()
    owners.record("ses_1", "alice")
    owners.record("ses_2", "bob")
    expect(owners.owner("ses_1")).toBe("alice")
    expect(owners.owner("ses_2")).toBe("bob")
    expect(owners.owner("ses_missing")).toBeUndefined()

    owners.forget("ses_1")
    expect(owners.owner("ses_1")).toBeUndefined()
    expect(owners.size).toBe(1)

    owners.clear()
    expect(owners.size).toBe(0)
  })

  it("ignores empty ids or principals", () => {
    const owners = new SessionOwners()
    owners.record("", "alice")
    owners.record("ses_1", "")
    expect(owners.size).toBe(0)
  })

  it("stays bounded and drops the oldest entry", () => {
    const owners = new SessionOwners(2)
    owners.record("ses_1", "alice")
    owners.record("ses_2", "bob")
    owners.record("ses_3", "carol")

    expect(owners.size).toBe(2)
    expect(owners.owner("ses_1")).toBeUndefined()
    expect(owners.owner("ses_2")).toBe("bob")
    expect(owners.owner("ses_3")).toBe("carol")
  })

  it("refreshes a re-recorded entry so active sessions are not evicted", () => {
    const owners = new SessionOwners(2)
    owners.record("ses_1", "alice")
    owners.record("ses_2", "bob")
    // Touching ses_1 makes ses_2 the oldest, not ses_1.
    owners.record("ses_1", "alice")
    owners.record("ses_3", "carol")

    expect(owners.owner("ses_1")).toBe("alice")
    expect(owners.owner("ses_2")).toBeUndefined()
    expect(owners.owner("ses_3")).toBe("carol")
  })

  it("keeps the first claimant of a session", () => {
    const owners = new SessionOwners()
    owners.record("ses_1", "alice")
    // A request for someone else's session must not re-route its events.
    owners.record("ses_1", "mallory")

    expect(owners.owner("ses_1")).toBe("alice")
  })
})
