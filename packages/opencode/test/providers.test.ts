import { describe, expect, it } from "vitest"
import { FAKE_MODELS } from "../src/fake-completion"
import { FakeBackend } from "../src/fake"

describe("fake provider inventory", () => {
  it("starts without a model and makes one appear after a key connect", async () => {
    const backend = new FakeBackend({ seedModels: false })
    expect(await backend.listModels()).toEqual([])

    const [provider] = await backend.listProviders()
    expect(provider?.methods.map((method) => method.type)).toEqual(["key", "oauth", "command"])

    await backend.connectProviderKey({
      providerID: "fake-cloud",
      methodID: "api-key",
      key: "test-api-key-123",
      answer: { region: "eu" },
    })

    expect(await backend.listModels()).toEqual([
      FAKE_MODELS.find((model) => model.default),
    ])
    expect(backend.recordedProviders().connects).toEqual([
      {
        providerID: "fake-cloud",
        methodID: "api-key",
        label: null,
        keyLength: "test-api-key-123".length,
      },
    ])
    const [connected] = await backend.listProviders()
    expect(connected?.connected).toBe(true)
  })

  it("keeps the secret out of every record and probe", async () => {
    const backend = new FakeBackend({ seedModels: false })
    await backend.connectProviderKey({
      providerID: "fake-cloud",
      methodID: "api-key",
      key: "super-secret-key",
      answer: { region: "eu" },
    })
    expect(JSON.stringify(backend.recordedProviders().connects)).not.toContain("super-secret-key")
    expect(JSON.stringify(await backend.listProviders())).not.toContain("super-secret-key")
  })

  it("polls an OAuth attempt through pending to complete", async () => {
    let now = 0
    const backend = new FakeBackend({ seedModels: false, now: () => now, oauthDelayMs: 500 })
    const attempt = await backend.startProviderOAuth({
      providerID: "fake-cloud",
      methodID: "browser",
    })
    expect(await backend.providerOAuthStatus({ providerID: "fake-cloud", attemptID: attempt.id })).toBe(
      "pending",
    )
    now = 500
    expect(await backend.providerOAuthStatus({ providerID: "fake-cloud", attemptID: attempt.id })).toBe(
      "complete",
    )
    expect((await backend.listModels()).length).toBe(1)
  })

  it("cancels an OAuth attempt and rejects a later poll", async () => {
    const backend = new FakeBackend({ oauthDelayMs: 60_000 })
    const attempt = await backend.startProviderOAuth({
      providerID: "fake-cloud",
      methodID: "browser",
    })
    await backend.cancelProviderOAuth({ providerID: "fake-cloud", attemptID: attempt.id })
    await expect(
      backend.providerOAuthStatus({ providerID: "fake-cloud", attemptID: attempt.id }),
    ).rejects.toMatchObject({ code: "not_found" })
    expect(backend.recordedProviders()).toMatchObject({ oauthStarts: 1, oauthCancels: 1 })
  })

  it("applies the browser completion at session creation", async () => {
    const backend = new FakeBackend()
    const session = await backend.createSession({
      directory: "/workspace",
      model: "fake/echo",
      agent: "build",
    })
    expect(backend.sessionCompletion(session.id)).toEqual({ model: "fake/echo", agent: "build" })
  })
})

