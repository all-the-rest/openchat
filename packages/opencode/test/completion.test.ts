import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src/fake"
import { FAKE_MODELS } from "../src/fake-completion"

describe("completion catalogue and forwarding", () => {
  it("exposes a non-empty fake catalogue with variants and a deprecated model", async () => {
    const backend = new FakeBackend()
    expect(await backend.listModels()).toEqual(FAKE_MODELS)
    expect(FAKE_MODELS.some((model) => model.variants.length >= 2)).toBe(true)
    expect(FAKE_MODELS.some((model) => model.status === "deprecated")).toBe(true)
    expect(FAKE_MODELS.filter((model) => model.default)).toHaveLength(1)
    expect(await backend.listAgents()).toEqual([
      { id: "build", name: "Build", description: "Deterministic scenario runner" },
    ])
  })

  it("records the persisted choice on the fake without changing the answer", async () => {
    const backend = new FakeBackend({ delayMs: 0 })
    const session = await backend.createSession({ directory: "/workspace" })
    await backend.prompt(session.id, {
      text: "hello",
      model: "fake/echo",
      variant: "thorough",
      agent: "build",
    })
    expect(backend.recordedPrompt(session.id)).toEqual({
      text: "hello",
      model: "fake/echo",
      variant: "thorough",
      agent: "build",
    })
  })
})
