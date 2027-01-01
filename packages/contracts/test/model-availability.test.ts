import { describe, expect, it } from "vitest"
import { modelAvailability, modelAvailabilityPolicySchema, previewModelAvailability } from "../src/model-availability"

const candidate = (providerID: string, modelID: string, configuredAndPermitted = true) => ({ providerID, modelID, configuredAndPermitted })
const policy = modelAvailabilityPolicySchema.parse({ defaultEnabled: false, rules: [
  { id: "glob", providerID: "one", match: "glob", pattern: "chat-*", action: "enable" },
  { id: "substring", providerID: null, match: "substring", pattern: "experimental", action: "disable" },
  { id: "exact", providerID: "one", match: "exact", pattern: "chat-experimental", action: "enable" },
  { id: "explicit-deny", providerID: "one", match: "exact", pattern: "chat-blocked", action: "disable" },
  { id: "explicit-allow", providerID: "one", match: "exact", pattern: "chat-blocked", action: "enable" },
] })

describe("model availability rules", () => {
  it("matches provider-qualified IDs with deterministic exact precedence and deny on ties", () => {
    expect(modelAvailability(policy, candidate("one", "chat-abc"))).toEqual({ enabled: true, reason: "rule", ruleId: "glob" })
    expect(modelAvailability(policy, candidate("other", "chat-abc")).enabled).toBe(false)
    expect(modelAvailability(policy, candidate("one", "chat-experimental"))).toEqual({ enabled: true, reason: "rule", ruleId: "exact" })
    expect(modelAvailability(policy, candidate("one", "chat-blocked"))).toEqual({ enabled: false, reason: "rule", ruleId: "explicit-deny" })
    expect(modelAvailability(policy, candidate("one", "chat-abc-experimental"))).toEqual({ enabled: false, reason: "rule", ruleId: "substring" })
  })
  it("never admits an unavailable/discovered-only model even if a rule enables it", () => {
    expect(modelAvailability(policy, candidate("one", "chat-abc", false))).toEqual({ enabled: false, reason: "outside-catalogue" })
  })
  it("matches literal special characters, Unicode and bounded wildcard patterns", () => {
    const p = modelAvailabilityPolicySchema.parse({ defaultEnabled: false, rules: [
      { id: "literal", providerID: "p", match: "glob", pattern: "[m].?*", action: "enable" },
    ] })
    expect(modelAvailability(p, candidate("p", "[m].é")).enabled).toBe(true)
    expect(modelAvailability(p, candidate("p", "m.x")).enabled).toBe(false)
    expect(modelAvailability(p, candidate("p", "[m].")).enabled).toBe(false)
  })
  it("bounds bulk preview work and preserves per-model explanations", () => {
    expect(previewModelAvailability(policy, [candidate("one", "chat-abc"), candidate("other", "chat-abc")])?.map((row) => row.enabled)).toEqual([true, false])
    const expensive = modelAvailabilityPolicySchema.parse({ defaultEnabled: true, rules: Array.from({ length: 100 }, (_, i) => ({ id: String(i), providerID: null, match: "glob", pattern: "?".repeat(200), action: "enable" })) })
    expect(previewModelAvailability(expensive, Array.from({ length: 1_000 }, () => candidate("p", "x".repeat(200))))).toBeNull()
    expect(modelAvailability({ defaultEnabled: true, rules: [] }, candidate("elsewhere", "m")).enabled).toBe(true)
  })
  it("rejects malformed, ambiguous exact, oversized or duplicate rules", () => {
    const rule = { id: "r", providerID: "p", match: "exact", pattern: "x", action: "enable" }
    expect(modelAvailabilityPolicySchema.safeParse({ defaultEnabled: false, rules: [{ ...rule, providerID: null }] }).success).toBe(false)
    expect(modelAvailabilityPolicySchema.safeParse({ defaultEnabled: false, rules: [{ ...rule, pattern: "x".repeat(201) }] }).success).toBe(false)
    expect(modelAvailabilityPolicySchema.safeParse({ defaultEnabled: false, rules: [rule, rule] }).success).toBe(false)
    expect(modelAvailabilityPolicySchema.safeParse({ defaultEnabled: false, rules: [{ ...rule, match: "regex" }] }).success).toBe(false)
  })
})
