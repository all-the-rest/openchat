import { describe, expect, it } from "vitest"
import { StateStore, pkceChallenge } from "../src/auth/state-store"

describe("StateStore", () => {
  it("mints a state with at least 128 bits of entropy", () => {
    const store = new StateStore()
    const { state, challenge } = store.create("https://chat.example.com/api/auth/google/callback")
    // base64url: 32 CSPRNG bytes -> 43 chars, 256 bits.
    expect(Buffer.from(state, "base64url").length).toBe(32)
    expect(challenge.length).toBeGreaterThan(0)
  })

  it("consumes the state exactly once (replay finds nothing)", () => {
    const store = new StateStore()
    const { state, challenge } = store.create("https://chat.example.com/api/auth/google/callback")
    const first = store.consume(state)
    expect(first?.challenge).toBe(challenge)
    expect(first?.redirectUri).toBe("https://chat.example.com/api/auth/google/callback")
    expect(store.consume(state)).toBeNull()
    expect(store.size()).toBe(0)
  })

  it("expires entries after 10 minutes", () => {
    let now = 1_000_000
    const store = new StateStore({ now: () => now, ttlMs: 10 * 60_000 })
    const { state } = store.create("https://chat.example.com/api/auth/google/callback")
    now += 10 * 60_000 - 1
    expect(store.consume(state)).not.toBeNull()
    const second = store.create("https://chat.example.com/api/auth/google/callback")
    now += 10 * 60_000
    expect(store.consume(second.state)).toBeNull()
  })

  it("caps live entries and evicts the oldest", () => {
    const store = new StateStore({ maxEntries: 2 })
    const first = store.create("https://a.example").state
    store.create("https://b.example")
    store.create("https://c.example")
    expect(store.size()).toBe(2)
    expect(store.consume(first)).toBeNull()
  })

  it("matches the RFC 7636 S256 test vector", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    )
  })
})
