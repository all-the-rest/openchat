import { describe, expect, it } from "vitest"
import {
  standingRule,
  standingRuleCaveat,
  standingRuleMessage,
  toolStandingRuleMessage,
} from "../src/chat/standingRule"

describe("standing-rule formatter", () => {
  it("names the exact rule for a derivable request", () => {
    const request = { tool: "bash", resources: ["src/**/*.ts"] }
    expect(standingRule(request)).toEqual({ tool: "bash", resource: "src/**/*.ts" })
    expect(standingRuleMessage(request)).toEqual({
      key: "approvals.standingRuleExact",
      values: { tool: "bash", resource: "src/**/*.ts" },
    })
  })

  it("returns the caveat reason instead of a rule when derivation is blocked", () => {
    expect(standingRule({ tool: "code", resources: [] })).toBeNull()
    expect(standingRuleMessage({ tool: "code", resources: [] })).toEqual({
      key: "approvals.standingRuleCode",
    })
    expect(standingRuleMessage({ tool: "bash", resources: [""] })).toEqual({
      key: "approvals.standingRuleResource",
    })
    expect(standingRuleMessage({ tool: "bash", resources: ["x".repeat(257)] })).toEqual({
      key: "approvals.standingRuleResource",
    })
  })

  it("names no rule when the request shows no resource", () => {
    expect(standingRule({ tool: "bash", resources: [] })).toBeNull()
    expect(standingRuleMessage({ tool: "bash", resources: [] })).toBeNull()
  })

  it("pins the first-resource boundary in code points", () => {
    expect(standingRuleCaveat({ tool: "bash", resources: [""] })).toBe("resource")
    expect(standingRuleCaveat({ tool: "bash", resources: ["x".repeat(256)] })).toBeNull()
    expect(standingRuleCaveat({ tool: "bash", resources: ["x".repeat(257)] })).toBe("resource")
    // Code points, not UTF-16 units: 256 astral chars are within the bound.
    expect(standingRuleCaveat({ tool: "bash", resources: ["😀".repeat(256)] })).toBeNull()
    expect(standingRuleCaveat({ tool: "bash", resources: ["😀".repeat(257)] })).toBe("resource")
  })

  it("formats a whole-tool allow policy with the same wording", () => {
    expect(toolStandingRuleMessage("read_file")).toEqual({
      key: "approvals.standingRuleExactTool",
      values: { tool: "read_file" },
    })
  })
})
