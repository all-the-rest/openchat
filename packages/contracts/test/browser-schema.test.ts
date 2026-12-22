import { describe, expect, it } from "vitest"
import {
  browserActionSchema,
  browserAttachSchema,
  hasForbiddenArgKey,
} from "../src/browser"

const action = {
  attachmentID: "att_1",
  action: "click",
  tabID: "tab_1",
  args: {},
}

describe("browser contract guards", () => {
  it("rejects forbidden argument keys at any depth", () => {
    const forbidden = [
      { url: "https://example.com" },
      { nested: { evaluate: "document.cookie" } },
      { rows: [{ script: "alert(1)" }] },
      { deep: { deeper: { cdp: "Runtime.evaluate" } } },
      { method: "POST" },
      { list: [{ params: {} }] },
    ]
    for (const args of forbidden) {
      expect(hasForbiddenArgKey(args), JSON.stringify(args)).toBe(true)
      expect(browserActionSchema.safeParse({ ...action, args }).success).toBe(false)
    }
    expect(hasForbiddenArgKey({ x: 10, nested: [{ y: 20 }], label: "ok" })).toBe(false)
  })

  it("rejects unknown keys on attach and action bodies", () => {
    expect(
      browserAttachSchema.safeParse({ surface: "browser", version: 1, role: "viewer" }).success,
    ).toBe(true)
    expect(
      browserAttachSchema.safeParse({ surface: "browser", version: 1, url: "https://x" }).success,
    ).toBe(false)
    expect(browserActionSchema.safeParse({ ...action, script: "alert(1)" }).success).toBe(false)
  })
})
