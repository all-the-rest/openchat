import { z } from "zod"

/**
 * Owner policy: per-agent custom instructions, custom rules and session
 * handoffs. Instructions are standing preferences for one agent; rules are
 * per-action boundaries (act freely / only when told / ask / hand off) that
 * never grant access by themselves. Both are host-owned text: adapters
 * sanitize and bound them on the way out and never echo them into errors.
 */

/** Standing instructions of one agent. Empty text means none were set. */
export interface AgentInstructions {
  agent: string
  instructions: string
}

export const putAgentInstructionsRequestSchema = z.object({
  /** The host caps instructions at 8000 characters. */
  instructions: z.string().max(8000),
})

export type PutAgentInstructionsRequest = z.infer<
  typeof putAgentInstructionsRequestSchema
>

/** How a matching action may proceed without asking again. */
export const CUSTOM_RULE_MODES = ["auto", "explicit-only", "ask", "handoff"] as const
export type CustomRuleMode = (typeof CUSTOM_RULE_MODES)[number]

/**
 * What a rule matches: a tool (optionally of one server) and/or a resource
 * pattern. A bare `server` without `tool` is not a valid pattern.
 */
export const actionPatternSchema = z
  .object({
    tool: z.string().trim().min(1).max(128).regex(/^\S+$/, "tool must not contain whitespace").optional(),
    server: z.string().trim().min(1).max(128).regex(/^\S+$/, "server must not contain whitespace").optional(),
    resource: z.string().min(1).max(512).optional(),
  })
  .refine((value) => value.tool !== undefined || value.server !== undefined, {
    message: "actionPattern requires tool and/or server",
  })
  .refine((value) => value.server === undefined || value.tool !== undefined, {
    message: "actionPattern.server requires actionPattern.tool",
  })

export type ActionPattern = z.infer<typeof actionPatternSchema>

/** One custom rule. Epoch-ms timestamps; `note` is absent when unset. */
export interface CustomRule {
  id: string
  actionPattern: ActionPattern
  mode: CustomRuleMode
  note?: string
  createdAt: number
  updatedAt: number
}

export const createCustomRuleRequestSchema = z.object({
  actionPattern: actionPatternSchema,
  mode: z.enum(CUSTOM_RULE_MODES),
  note: z.string().max(1000).optional(),
})

export type CreateCustomRuleRequest = z.infer<typeof createCustomRuleRequestSchema>

/**
 * Partial rule update: absent fields keep their stored value; `note: null`
 * clears the note (absent `note` keeps it). At least one field must be set.
 */
export const updateCustomRuleRequestSchema = z
  .object({
    actionPattern: actionPatternSchema.optional(),
    mode: z.enum(CUSTOM_RULE_MODES).optional(),
    note: z.string().max(1000).nullable().optional(),
  })
  .refine(
    (value) =>
      value.actionPattern !== undefined ||
      value.mode !== undefined ||
      value.note !== undefined,
    { message: "Provide at least one of actionPattern, mode or note" },
  )

export type UpdateCustomRuleRequest = z.infer<typeof updateCustomRuleRequestSchema>

export const markHandoffHandledRequestSchema = z.object({
  status: z.literal("handled"),
})

export type MarkHandoffHandledRequest = z.infer<
  typeof markHandoffHandledRequestSchema
>

/**
 * One item handed off to the owner instead of being auto-approved. `detail`
 * is the host-sanitized payload describing the action. `handledAt` is null
 * until the owner marks the handoff handled.
 */
export interface SessionHandoff {
  id: string
  sessionID: string
  ruleID: string
  tool: string
  status: string
  detail: unknown
  createdAt: number
  handledAt: number | null
}
