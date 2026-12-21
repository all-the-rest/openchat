import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src"

async function fakeWithSession(): Promise<{ backend: FakeBackend; sessionID: string }> {
  const backend = new FakeBackend({ delayMs: 0 })
  const info = await backend.createSession({ directory: "/workspace" })
  return { backend, sessionID: info.id }
}

describe("fake instructions", () => {
  it("stores and reads back one entry", async () => {
    const { backend, sessionID } = await fakeWithSession()

    await backend.putInstruction(sessionID, "memory.index", "never forget")

    expect(backend.getInstruction(sessionID, "memory.index")).toBe("never forget")
  })

  it("rejects an unknown session without storing anything", async () => {
    const { backend } = await fakeWithSession()

    await expect(
      backend.putInstruction("ses_missing", "note", "value"),
    ).rejects.toMatchObject({ code: "not_found" })
  })

  it("accepts the memory.index key", async () => {
    const { backend, sessionID } = await fakeWithSession()

    await backend.putInstruction(sessionID, "memory.index", "index text")

    expect(backend.getInstruction(sessionID, "memory.index")).toBe("index text")
  })

  it("replaces the value when the same key is written again", async () => {
    const { backend, sessionID } = await fakeWithSession()

    await backend.putInstruction(sessionID, "note", "first")
    await backend.putInstruction(sessionID, "note", "second")
    expect(backend.getInstruction(sessionID, "note")).toBe("second")
  })
})
