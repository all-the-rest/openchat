import { describe, expect, it } from "vitest"
import type { AppServer } from "@openchat/contracts"
import { BackendError, FakeBackend } from "../src"

function server(servers: AppServer[], name: string): AppServer {
  const found = servers.find((entry) => entry.name === name)
  if (!found) throw new Error(`No server ${name}`)
  return found
}

describe("fake apps", () => {
  it("is deterministic and reachable in every status", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000 })

    const first = await backend.listApps()
    const second = await backend.listApps()
    expect(first).toEqual(second)
    expect(first.servers.map((entry) => entry.status)).toEqual([
      "connected",
      "needs_auth",
      "failed",
      "disabled",
      "pending",
    ])
    expect(first.skills.map((skill) => skill.id)).toEqual(["review", "release"])
    // `needs_auth` and `failed` are the only states with an error.
    expect(first.servers.filter((entry) => entry.error !== undefined)).toHaveLength(2)
  })

  it("moves a server through connect and disconnect and records the calls", async () => {
    const calls: Array<[string, string]> = []
    const backend = new FakeBackend({
      delayMs: 0,
      onAppAction: (action, name) => calls.push([action, name]),
    })

    await backend.connectApp("github")
    expect(server((await backend.listApps()).servers, "github")).toEqual({
      name: "github",
      title: "GitHub",
      status: "connected",
    })

    await backend.disconnectApp("github")
    expect(server((await backend.listApps()).servers, "github").status).toBe("pending")

    expect(calls).toEqual([
      ["connect", "github"],
      ["disconnect", "github"],
    ])
  })

  it("refuses an unknown server and a disabled one", async () => {
    const backend = new FakeBackend({ delayMs: 0 })

    const unknown = await backend.connectApp("nope").catch((error: unknown) => error)
    expect((unknown as BackendError).code).toBe("not_found")

    const disabled = await backend.connectApp("notes").catch((error: unknown) => error)
    expect((disabled as BackendError).code).toBe("conflict")
    expect(server((await backend.listApps()).servers, "notes").status).toBe("disabled")
  })

  it("reports an absent capability as unsupported", async () => {
    const backend = new FakeBackend({ delayMs: 0, appsAvailable: false })
    const failure = await backend.listApps().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(BackendError)
    expect((failure as BackendError).code).toBe("unsupported")
    // The search source follows the same fact instead of inventing hits.
    const outcome = await backend.search({ query: "github", sources: ["apps"], limit: 10 })
    expect(outcome.available).not.toContain("apps")
    expect(outcome.hits).toEqual([])
  })

  it("keeps a search hit's status in step with the app list", async () => {
    const backend = new FakeBackend({ delayMs: 0 })
    const before = await backend.search({ query: "github", sources: ["apps"], limit: 10 })
    expect(before.hits[0]).toMatchObject({ app: "github", status: "needs_auth" })

    await backend.connectApp("github")
    const after = await backend.search({ query: "github", sources: ["apps"], limit: 10 })
    expect(after.hits[0]).toMatchObject({ app: "github", status: "connected" })
    expect(server((await backend.listApps()).servers, "github").status).toBe("connected")
  })
})
