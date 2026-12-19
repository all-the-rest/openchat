import { describe, expect, it } from "vitest"
import { currentHansUser, FakeBackend } from "@openchat/opencode"

import { createApp } from "../src/app"
import { makeConfig, testAccountStore } from "./helpers"

/** One throwaway admin for the app; warm-up needs no login. */
const accounts = testAccountStore()

describe("boot principal warm-up (#99)", () => {
  it("opens an event hub for a boot principal before any request", () => {
    const config = makeConfig()
    const backend = new FakeBackend({ workspace: config.WORKSPACE_DIR })
    const seen: Array<string | undefined> = []
    const original = backend.subscribe.bind(backend)
    backend.subscribe = (signal?: AbortSignal) => {
      seen.push(currentHansUser())
      return original(signal)
    }
    const app = createApp({
      accountStore: accounts,
      config,
      backend,
      warmPrincipals: ["u_warm"],
    })
    try {
      // The hub's observer opens its Hans stream inside the warmed principal's
      // identity context, so automation events and push are observed from boot.
      expect(seen).toContain("u_warm")
    } finally {
      app.stop()
    }
  })

  it("stays lazy without warm principals", () => {
    const config = makeConfig()
    const backend = new FakeBackend({ workspace: config.WORKSPACE_DIR })
    const seen: Array<string | undefined> = []
    const original = backend.subscribe.bind(backend)
    backend.subscribe = (signal?: AbortSignal) => {
      seen.push(currentHansUser())
      return original(signal)
    }
    const app = createApp({ accountStore: accounts, config, backend })
    try {
      expect(seen).toHaveLength(0)
    } finally {
      app.stop()
    }
  })
})
