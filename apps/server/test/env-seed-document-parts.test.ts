import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"

const CREDENTIALS = { OPENCHAT_PASSWORD: "dev-password" }

describe("FAKE_SEED_DOCUMENT_PARTS", () => {
  it("is off by default and only on when the E2E stack asks", () => {
    const warn = () => {}
    const seed = (value?: string) =>
      loadEnv({
        source: { ...CREDENTIALS, ...(value ? { FAKE_SEED_DOCUMENT_PARTS: value } : {}) },
        warn,
      }).FAKE_SEED_DOCUMENT_PARTS
    expect(seed()).toBe(false)
    expect(seed("off")).toBe(false)
    expect(seed("on")).toBe(true)
  })
})
