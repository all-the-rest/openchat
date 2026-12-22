import type { PermissionRequest } from "@openchat/contracts"
import type { MessageKey, MessageVars } from "../i18n"

/**
 * Why an `always` answer may not create a standing rule, as far as the
 * request fields the UI actually has can prove (#73 fix round). Hans
 * derives the rule host-side from the stored request and skips derivation
 * for the `code` tool and for empty/over-long resources; rows without
 * resources (Hans) cannot prove either way, so they return `null` and the
 * corrected generic note covers them — no per-request certainty is claimed
 * where the backend fields do not provide it.
 */
export type StandingRuleCaveat = "code" | "resource" | null

export function standingRuleCaveat(
  request: Pick<PermissionRequest, "tool" | "resources">,
): StandingRuleCaveat {
  if (request.tool === "code") return "code"
  // Derivation is single-resource (the fake derives from `resources[0]`,
  // Hans from its one raw resource), so only the first resource counts.
  const first = request.resources[0]
  if (first !== undefined && (first.length === 0 || Array.from(first).length > 256)) {
    return "resource"
  }
  return null
}

/** The exact rule an `always` answer saves: one tool scoped to one resource. */
export interface StandingRule {
  tool: string
  resource: string
}

/**
 * The exact standing rule for a request, or `null` when none can be named:
 * a caveat blocks derivation, and a request without resources cannot prove
 * one either way (the generic note covers it).
 */
export function standingRule(
  request: Pick<PermissionRequest, "tool" | "resources">,
): StandingRule | null {
  if (standingRuleCaveat(request) !== null) return null
  const resource = request.resources[0]
  return resource === undefined ? null : { tool: request.tool, resource }
}

/** One localised line: a named rule or the reason it cannot be derived. */
export interface StandingRuleMessage {
  key: MessageKey
  values?: MessageVars
}

/**
 * The line to show with the always choice, or `null` when the request has
 * neither a derivable rule nor a specific caveat. Callers decide whether the
 * generic note stands in for `null`.
 */
export function standingRuleMessage(
  request: Pick<PermissionRequest, "tool" | "resources">,
): StandingRuleMessage | null {
  const rule = standingRule(request)
  if (rule !== null) {
    return {
      key: "approvals.standingRuleExact",
      values: { tool: rule.tool, resource: rule.resource },
    }
  }
  const caveat = standingRuleCaveat(request)
  if (caveat === "code") return { key: "approvals.standingRuleCode" }
  if (caveat === "resource") return { key: "approvals.standingRuleResource" }
  return null
}

/**
 * The rule of a whole-tool allow policy (tool settings carry no resource):
 * the same "Always allow" wording as a request-derived rule.
 */
export function toolStandingRuleMessage(tool: string): StandingRuleMessage {
  return { key: "approvals.standingRuleExactTool", values: { tool } }
}
