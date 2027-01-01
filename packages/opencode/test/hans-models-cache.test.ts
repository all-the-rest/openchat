import { describe, expect, it } from "vitest"
import { currentHansUser, runWithHansUser } from "../src/hans-identity"
import {
  hansBackend,
  jsonResponse,
  rejectsWith,
  sseResponse,
  waitUntil,
} from "./hans-helpers"

function turnFrames(): Response {
  return sseResponse([
    { type: "user", message: { id: 1, role: "user", content: "hi" } },
    { type: "done" },
  ])
}

async function settle(backend: ReturnType<typeof hansBackend>["backend"]): Promise<void> {
  await waitUntil(
    async () => (await backend.sessionContext("s1")).streaming === false,
    "catalogue turn to finish",
  )
}

describe("Hans model catalogue cache", () => {
  it("recovers from a cached empty catalogue by refetching", async () => {
    let reads = 0
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/api/models")) {
          reads += 1
          if (reads === 1) return jsonResponse({ data: [], default: null })
          return jsonResponse({
            data: [{ id: "m1", label: "Model One", default: true }],
            default: "m1",
          })
        }
        if (call.url.endsWith("/messages")) return turnFrames()
        if (call.url.endsWith("/api/sessions/s1/context")) {
          return jsonResponse({ usage: null })
        }
        if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
          return jsonResponse({ data: [{ id: "s1" }] })
        }
        return jsonResponse({}, 404)
      },
      { model: undefined },
    )
    expect(await backend.listModels()).toEqual([])
    expect(reads).toBe(1)

    expect(await backend.prompt("s1", { text: "hi", model: "m1" })).toEqual({
      messageID: "1",
    })
    expect(reads).toBe(2)
    expect(calls.find((call) => call.url.endsWith("/messages"))?.body).toEqual({
      content: "hi",
      model: "m1",
    })
    await settle(backend)
  })

  it("refreshes once on a miss and accepts a newly added model", async () => {
    let reads = 0
    let released = [{ id: "m1", label: "Model One", default: true }]
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/api/models")) {
          reads += 1
          return jsonResponse({ data: released, default: "m1" })
        }
        if (call.url.endsWith("/messages")) return turnFrames()
        if (call.url.endsWith("/api/sessions/s1/context")) {
          return jsonResponse({ usage: null })
        }
        if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
          return jsonResponse({ data: [{ id: "s1" }] })
        }
        return jsonResponse({}, 404)
      },
      { model: undefined },
    )
    expect((await backend.listModels()).map((model) => model.id)).toEqual(["m1"])
    expect(reads).toBe(1)

    released = [
      { id: "m1", label: "Model One", default: true },
      { id: "m2", label: "Model Two", default: false },
    ]
    expect(await backend.prompt("s1", { text: "hi", model: "m2" })).toEqual({
      messageID: "1",
    })
    expect(reads).toBe(2)
    expect(calls.find((call) => call.url.endsWith("/messages"))?.body).toEqual({
      content: "hi",
      model: "m2",
    })
    await settle(backend)

    const missing = await rejectsWith(
      backend.prompt("s1", { text: "hi", model: "nope" }),
      "invalid",
    )
    expect(missing.message).toContain("nope")
    expect(reads).toBe(3)
  })

  it("accepts catalogue models when HANS_MODEL is set but rejects unknown ids", async () => {
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/api/models")) {
          return jsonResponse({
            data: [{ id: "m-other", label: "Other", default: true }],
            default: "m-other",
          })
        }
        if (call.url.endsWith("/messages")) return turnFrames()
        if (call.url.endsWith("/api/sessions/s1/context")) {
          return jsonResponse({ usage: null })
        }
        if (call.method === "GET" && call.url.endsWith("/api/sessions")) {
          return jsonResponse({ data: [{ id: "s1" }] })
        }
        return jsonResponse({}, 404)
      },
      { model: "fake-model" },
    )
    expect(await backend.prompt("s1", { text: "hi", model: "m-other" })).toEqual({
      messageID: "1",
    })
    expect(calls.find((call) => call.url.endsWith("/messages"))?.body).toEqual({
      content: "hi",
      model: "m-other",
    })
    await settle(backend)

    const missing = await rejectsWith(
      backend.prompt("s1", { text: "hi", model: "nope" }),
      "invalid",
    )
    expect(missing.message).toContain("nope")
  })

  it("refreshes the effective host default per principal", async () => {
    let changed = false
    const { backend, calls } = hansBackend(
      (call) => {
        if (call.url.endsWith("/api/models")) {
          const who = currentHansUser() ?? "none"
          const id = `model-${who}${changed && who === "alice" ? "-new" : ""}`
          return jsonResponse({
            data: [{ id, label: who, default: true }],
            default: id,
          })
        }
        return jsonResponse({}, 404)
      },
      { model: undefined },
    )
    const reads = () => calls.filter((call) => call.url.endsWith("/api/models")).length

    // Hans scopes the catalogue per user; a shared promise would show bob
    // alice's default model (and validate his prompts against her ids).
    const alice = await runWithHansUser("alice", () => backend.hostDefaultModel())
    const bob = await runWithHansUser("bob", () => backend.hostDefaultModel())
    expect(alice?.id).toBe("model-alice")
    expect(bob?.id).toBe("model-bob")
    expect(reads()).toBe(2)

    // A runtime default change must be visible to subsequent reads without
    // leaking one principal's model into another principal's catalogue.
    changed = true
    expect((await runWithHansUser("alice", () => backend.hostDefaultModel()))?.id).toBe("model-alice-new")
    expect(await runWithHansUser("bob", () => backend.hostDefaultModel())).toEqual(bob)
    expect(reads()).toBe(4)
  })
})
