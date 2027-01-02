import { describe, expect, it, vi } from "vitest"
import { FakeBackend } from "@openchat/opencode"
import { makeConfig } from "./helpers"

import { readOwnedSessionInventory, SessionOwners } from "../src/session-owners"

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

describe("authoritative owner inventory", () => {
  it("requests complete inventory and rejects malformed, duplicate or unavailable responses", async () => {
    const config = makeConfig()
    const backend = new FakeBackend({ workspace: config.WORKSPACE_DIR })
    const inventory = vi.spyOn(backend, "listOwnedSessionIDs")
      .mockResolvedValueOnce(["ses_1", "ses_2"])
      .mockResolvedValueOnce(["ses_1", "ses_1"])
      .mockResolvedValueOnce([""])
      .mockRejectedValueOnce(new Error("unavailable"))
    expect(await readOwnedSessionInventory(config, backend, "owner")).toEqual(new Set(["ses_1", "ses_2"]))
    expect(await readOwnedSessionInventory(config, backend, "owner")).toBeUndefined()
    expect(await readOwnedSessionInventory(config, backend, "owner")).toBeUndefined()
    expect(await readOwnedSessionInventory(config, backend, "owner")).toBeUndefined()
    expect(inventory.mock.calls).toEqual(Array.from({ length: 4 }, () => [{ requireComplete: true }]))
  })

  it("does not attribute a single-credential Hans inventory to another account", async () => {
    const config = { ...makeConfig(), BACKEND_MODE: "hans" as const, HANS_SSO_HEADER: "" }
    const backend = new FakeBackend({ workspace: config.WORKSPACE_DIR })
    const inventory = vi.spyOn(backend, "listOwnedSessionIDs").mockResolvedValue(["ses_1"])
    expect(await readOwnedSessionInventory(config, backend, "member", "owner")).toBeUndefined()
    expect(await readOwnedSessionInventory(config, backend, "owner")).toBeUndefined()
    expect(inventory).not.toHaveBeenCalled()
    expect(await readOwnedSessionInventory(config, backend, "owner", "owner")).toEqual(new Set(["ses_1"]))
    expect(await readOwnedSessionInventory({ ...config, AUTH_MODE: "basic" }, backend, "owner")).toEqual(new Set(["ses_1"]))
    expect(await readOwnedSessionInventory({ ...config, HANS_SSO_HEADER: "X-Test-User" }, backend, "member")).toEqual(new Set(["ses_1"]))
  })
})
