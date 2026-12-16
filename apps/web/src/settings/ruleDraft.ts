import type { CustomRule, CustomRuleMode } from "@openchat/contracts"
import { ApiError } from "../api/transport"
import type { MessageKey } from "../i18n"

export const MODE_LABEL: Record<CustomRuleMode, MessageKey> = {
  auto: "settings.ruleModeAuto",
  "explicit-only": "settings.ruleModeExplicitOnly",
  ask: "settings.ruleModeAsk",
  handoff: "settings.ruleModeHandoff",
}

export const MODE_HINT: Record<CustomRuleMode, MessageKey> = {
  auto: "settings.ruleModeAutoHint",
  "explicit-only": "settings.ruleModeExplicitOnlyHint",
  ask: "settings.ruleModeAskHint",
  handoff: "settings.ruleModeHandoffHint",
}

export interface Draft {
  tool: string
  server: string
  resource: string
  mode: CustomRuleMode
  note: string
}

export const EMPTY_DRAFT: Draft = { tool: "", server: "", resource: "", mode: "ask", note: "" }

/** One-line plain-text summary of a rule pattern from the host's own fields. */
export function patternSummary(rule: CustomRule): string {
  const parts = [rule.actionPattern.server, rule.actionPattern.tool, rule.actionPattern.resource]
    .filter((part) => part !== undefined && part.length > 0)
  return parts.join(" · ")
}

/** The pattern the current draft would send, trimmed like the write itself. */
export function draftPatternSummary(draft: Draft): string {
  return [draft.server.trim(), draft.tool.trim(), draft.resource.trim()]
    .filter((part) => part.length > 0)
    .join(" · ")
}

export interface DraftFieldError {
  field: "tool" | "server"
  key: MessageKey
}

/** Field-tied validation (#73 fix round): the first invalid field wins. */
export function validateDraft(draft: Draft): DraftFieldError | null {
  const tool = draft.tool.trim()
  const server = draft.server.trim()
  if (tool.length === 0) {
    return {
      field: "tool",
      key: server.length > 0 ? "settings.ruleServerNeedsTool" : "settings.ruleToolRequired",
    }
  }
  if (/\s/.test(tool)) return { field: "tool", key: "settings.ruleToolInvalid" }
  if (/\s/.test(server)) return { field: "server", key: "settings.ruleServerInvalid" }
  return null
}

/** The write pattern: tool/server/resource are all trimmed before sending. */
export function draftActionPattern(draft: Draft) {
  const tool = draft.tool.trim()
  const server = draft.server.trim()
  const resource = draft.resource.trim()
  return {
    tool,
    ...(server.length > 0 ? { server } : {}),
    ...(resource.length > 0 ? { resource } : {}),
  }
}

/** Seconds to show for a 429 write failure, with the neutral fallback. */
export function retryAfterSeconds(error: unknown): number | undefined {
  return error instanceof ApiError && error.status === 429 ? (error.retryAfter ?? 60) : undefined
}
