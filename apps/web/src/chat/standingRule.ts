import type { PermissionRequest } from "@openchat/contracts"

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
