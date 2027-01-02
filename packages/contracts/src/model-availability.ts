import { z } from "zod"

/** Declarative, bounded model rules. Globs are text matching, never shell commands or regex source. */
const boundedText = (max: number) => z.string().min(1).max(max).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value))
export const modelAvailabilityRuleSchema = z.strictObject({
  id: boundedText(100),
  providerID: boundedText(100).nullable(), // null explicitly matches all providers
  match: z.enum(["exact", "glob", "substring"]),
  pattern: boundedText(200),
  action: z.enum(["enable", "disable"]),
}).refine((rule) => rule.match !== "exact" || rule.providerID !== null, {
  message: "Exact model rules require a provider", path: ["providerID"],
})
export const modelAvailabilityPolicySchema = z.strictObject({
  defaultEnabled: z.boolean(),
  rules: z.array(modelAvailabilityRuleSchema).max(100),
}).refine(({ rules }) => new Set(rules.map((rule) => rule.id)).size === rules.length, {
  message: "Duplicate rule ID", path: ["rules"],
})
export type ModelAvailabilityRule = z.infer<typeof modelAvailabilityRuleSchema>
export type ModelAvailabilityPolicy = z.infer<typeof modelAvailabilityPolicySchema>

export interface ModelAvailabilityCandidate {
  providerID: string
  modelID: string
  /** Asserted only by the authoritative, user-filtered configured catalogue. */
  configuredAndPermitted: boolean
}
export interface ModelAvailabilityDecision {
  enabled: boolean
  reason: "outside-catalogue" | "provider-default" | "rule"
  ruleId?: string
}

/** Bounded dynamic programming matcher: '*' means zero or more characters,
 * '?' means one character, all other characters are literal. No regex engine. */
function globMatches(pattern: string, value: string): boolean {
  const chars = Array.from(value)
  let previous = new Uint8Array(chars.length + 1)
  previous[0] = 1
  for (const token of pattern) {
    const next = new Uint8Array(chars.length + 1)
    if (token === "*") next[0] = previous[0]!
    for (let j = 1; j <= chars.length; j += 1) {
      next[j] = token === "*" ? (next[j - 1]! || previous[j]!) :
        ((token === "?" || token === chars[j - 1]) ? previous[j - 1]! : 0)
    }
    previous = next
  }
  return previous[chars.length] === 1
}

function matches(rule: ModelAvailabilityRule, candidate: ModelAvailabilityCandidate): boolean {
  if (rule.providerID !== null && rule.providerID !== candidate.providerID) return false
  switch (rule.match) {
    case "exact": return rule.pattern === candidate.modelID
    case "glob": return globMatches(rule.pattern, candidate.modelID)
    case "substring": return candidate.modelID.includes(rule.pattern)
  }
}

/** Pure preview/admission decision over an already authorized catalogue.
 * Exact per-provider choices beat patterns; deny wins equal precedence.
 * The rule order provides a stable explanation among equally ranked rules.
 * Never offer unconfigured/discovered or otherwise unauthorized models. */
export function modelAvailability(
  policy: ModelAvailabilityPolicy,
  candidate: ModelAvailabilityCandidate,
): ModelAvailabilityDecision {
  if (!candidate.configuredAndPermitted || !candidate.providerID || candidate.providerID.length > 100 || !candidate.modelID || candidate.modelID.length > 200) {
    return { enabled: false, reason: "outside-catalogue" }
  }
  let best: ModelAvailabilityRule | undefined
  for (const rule of policy.rules) {
    if (!matches(rule, candidate)) continue
    if (!best || (rule.match === "exact" && best.match !== "exact") ||
      ((rule.match === "exact") === (best.match === "exact") && rule.action === "disable" && best.action === "enable")) {
      best = rule
    }
  }
  return best ? { enabled: best.action === "enable", reason: "rule", ruleId: best.id }
    : { enabled: policy.defaultEnabled, reason: "provider-default" }
}

/** A bounded batch preview. Callers must never repeatedly evaluate a large,
 * unchecked catalogue on the request/UI thread. This limit is conservative
 * (upper-bound DP cells plus literal match work) and reports a clear failure. */
export const MAX_AVAILABILITY_PREVIEW_MODELS = 1_000
const MAX_PREVIEW_WORK = 8_000_000
export function previewModelAvailability(
  policy: ModelAvailabilityPolicy,
  candidates: readonly ModelAvailabilityCandidate[],
): ModelAvailabilityDecision[] | null {
  if (candidates.length > MAX_AVAILABILITY_PREVIEW_MODELS) return null
  let work = 0
  for (const candidate of candidates) {
    if (!candidate.configuredAndPermitted) continue
    for (const rule of policy.rules) {
      if (rule.providerID !== null && rule.providerID !== candidate.providerID) continue
      work += (Math.min(candidate.modelID.length, 200) + 1) * (rule.pattern.length + 1)
      if (work > MAX_PREVIEW_WORK) return null
    }
  }
  return candidates.map((candidate) => modelAvailability(policy, candidate))
}

/** Read-only server preview, never a saved policy or admission result. */
export const modelAvailabilityPreviewResponseSchema = z.strictObject({
  rows: z.array(z.strictObject({
    providerID: boundedText(100),
    modelID: boundedText(200),
    enabled: z.boolean(),
  })).max(MAX_AVAILABILITY_PREVIEW_MODELS),
}).refine(({ rows }) => new Set(rows.map((row) => JSON.stringify([row.providerID, row.modelID]))).size === rows.length, {
  message: "Ambiguous catalogue identity", path: ["rows"],
})
export type ModelAvailabilityPreviewResponse = z.infer<typeof modelAvailabilityPreviewResponseSchema>
