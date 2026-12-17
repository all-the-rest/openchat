import { describe, expect, it } from "vitest"
import { loadEnv } from "../src/env"
import { loadVapidEnv } from "../src/env-vapid"

const PUBLIC = "B".repeat(65)
const PRIVATE = "A".repeat(44)
const SUBJECT = "mailto:owner@example.test"
const trio = { VAPID_PUBLIC_KEY: PUBLIC, VAPID_PRIVATE_KEY: PRIVATE, VAPID_SUBJECT: SUBJECT }

describe("loadVapidEnv", () => {
  it("accepts a complete trio and a fully unconfigured host", () => {
    expect(loadVapidEnv(trio)).toEqual({
      VAPID_PUBLIC_KEY: PUBLIC,
      VAPID_PRIVATE_KEY: PRIVATE,
      VAPID_SUBJECT: SUBJECT,
    })
    expect(loadVapidEnv({})).toEqual({
      VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
      VAPID_SUBJECT: "",
    })
  })

  it.each([
    { VAPID_PUBLIC_KEY: PUBLIC },
    { VAPID_PRIVATE_KEY: PRIVATE },
    { VAPID_SUBJECT: SUBJECT },
    { VAPID_PUBLIC_KEY: PUBLIC, VAPID_PRIVATE_KEY: PRIVATE },
    { VAPID_PUBLIC_KEY: PUBLIC, VAPID_SUBJECT: SUBJECT },
    { VAPID_PRIVATE_KEY: PRIVATE, VAPID_SUBJECT: SUBJECT },
  ])("refuses a half-configured pair without echoing values", (partial) => {
    let message = ""
    try {
      loadVapidEnv(partial)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("VAPID")
    expect(message).not.toContain(PUBLIC)
    expect(message).not.toContain(PRIVATE)
    expect(message).not.toContain(SUBJECT)
  })

  it("rejects malformed keys and subjects by variable name only", () => {
    expect(() => loadVapidEnv({ ...trio, VAPID_PUBLIC_KEY: "short" })).toThrow(
      "VAPID_PUBLIC_KEY must be an unpadded base64url value",
    )
    expect(() => loadVapidEnv({ ...trio, VAPID_SUBJECT: "https://x?a=b" })).toThrow(
      "VAPID_SUBJECT must be a mailto: address or an https: URL",
    )
  })

  it("loads the trio through loadEnv without warning or logging a key", () => {
    const warnings: string[] = []
    const config = loadEnv({ source: { OPENCHAT_PASSWORD: "pw", ...trio }, warn: (m) => warnings.push(m) })
    expect(config).toMatchObject(trio)
    expect(warnings.join("\n")).not.toContain(PUBLIC)
    expect(warnings.join("\n")).not.toContain(PRIVATE)
  })
})
