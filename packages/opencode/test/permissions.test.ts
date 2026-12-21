import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"

describe("fake permissions", () => {
  it("lists an ask, removes it on a reply and rejects an unknown id", async () => {
    const backend = new FakeBackend()
    const session = await backend.createSession({ directory: "/workspace" })
    const asked = backend.askPermission(session.id, "bash", "Run pnpm test", ["pnpm test"])
    expect(asked.id).toBe("per_1")

    expect(await backend.listPermissions(session.id)).toEqual([asked])
    await backend.replyPermission(session.id, asked.id, "once")
    expect(await backend.listPermissions(session.id)).toEqual([])

    await expect(backend.replyPermission(session.id, asked.id, "deny")).rejects.toMatchObject({
      code: "not_found",
    })
  })

  it("mirrors the Hans standing rule on always, and only on always", async () => {
    const backend = new FakeBackend()
    const session = await backend.createSession({ directory: "/workspace" })

    const once = backend.askPermission(session.id, "write_file", "Write notes", ["notes.md"])
    await backend.replyPermission(session.id, once.id, "once")
    expect(await backend.listRules()).toEqual([])

    const denied = backend.askPermission(session.id, "write_file", "Write notes", ["notes.md"])
    await backend.replyPermission(session.id, denied.id, "deny")
    expect(await backend.listRules()).toEqual([])

    const always = backend.askPermission(session.id, "write_file", "Write notes", ["notes.md"])
    await backend.replyPermission(session.id, always.id, "always")
    const rules = await backend.listRules()
    expect(rules).toHaveLength(1)
    expect(rules[0]).toMatchObject({
      actionPattern: { tool: "write_file", resource: "notes.md" },
      mode: "auto",
    })
  })

  it("emits an answered event carrying the decision", async () => {
    const backend = new FakeBackend()
    const session = await backend.createSession({ directory: "/workspace" })
    const seen: string[] = []
    const controller = new AbortController()
    const stream = (async () => {
      for await (const envelope of backend.subscribe(controller.signal)) seen.push(envelope.type)
    })()

    const asked = backend.askPermission(session.id, "read", "Read a file")
    await backend.replyPermission(session.id, asked.id, "deny")
    await new Promise((resolve) => setTimeout(resolve, 10))
    controller.abort()
    await stream

    expect(seen).toEqual(["permission.asked", "permission.replied"])
  })
})

