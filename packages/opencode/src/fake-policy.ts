import type {
  ActionPattern,
  AgentInstructions,
  CreateCustomRuleRequest,
  CustomRule,
  SessionHandoff,
  UpdateCustomRuleRequest,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import { clone } from "./fake-parts"
import { FakeMcpSurface, type FakeMcpSurfaceOptions } from "./fake-mcp"

/** Mirrors the host instructions cap; enforced before anything is stored. */
const MAX_INSTRUCTIONS_CHARS = 8000

function requireAgentID(agentID: string): string {
  const agent = agentID.trim()
  if (agent.length === 0) throw new BackendError("invalid", "An agent id is required")
  return agent
}

/** Allocation sequence of a fake rule id (`rule_fake_<n>`); 0 when absent. */
function fakeRuleSequence(id: string): number {
  const match = /(\d+)$/.exec(id)
  return match ? Number(match[1]) : 0
}

function requireRuleID(id: string): string {
  const ruleID = id.trim()
  if (ruleID.length === 0) throw new BackendError("invalid", "A rule id is required")
  return ruleID
}

/**
 * Owner-policy state of the fake backend (#73): per-agent instructions,
 * custom rules and seeded handoffs. The fake accepts any non-empty agent id
 * (its agent registry is fixed fixtures, and the lifecycle owns sessions);
 * handoff session checks live in the lifecycle, which wraps these raw ops.
 */
export class FakePolicyStore extends FakeMcpSurface {
  private readonly policyClock: () => number
  private readonly instructionsByAgent = new Map<string, string>()
  private readonly rulesByID = new Map<string, CustomRule>()
  private readonly handoffsBySession = new Map<string, SessionHandoff[]>()
  private ruleSequence = 0

  constructor(options: FakeMcpSurfaceOptions = {}) {
    super(options)
    this.policyClock = options.now ?? (() => Date.now())
  }

  async getAgentInstructions(agentID: string): Promise<AgentInstructions> {
    const agent = requireAgentID(agentID)
    return { agent, instructions: this.instructionsByAgent.get(agent) ?? "" }
  }

  async putAgentInstructions(
    agentID: string,
    text: string,
  ): Promise<AgentInstructions> {
    const agent = requireAgentID(agentID)
    if (Array.from(text).length > MAX_INSTRUCTIONS_CHARS) {
      throw new BackendError(
        "invalid",
        `Instructions must be at most ${MAX_INSTRUCTIONS_CHARS} characters`,
      )
    }
    if (text.trim().length === 0) {
      this.instructionsByAgent.delete(agent)
      return { agent, instructions: "" }
    }
    this.instructionsByAgent.set(agent, text)
    return { agent, instructions: text }
  }

  async listRules(): Promise<CustomRule[]> {
    return [...this.rulesByID.values()]
      // Ties break by allocation sequence (the monotonic numeric id suffix),
      // oldest first — never lexicographically, where rule_fake_10 would
      // sort before rule_fake_2.
      .sort(
        (left, right) =>
          left.createdAt - right.createdAt ||
          fakeRuleSequence(left.id) - fakeRuleSequence(right.id),
      )
      .map((rule) => clone(rule))
  }

  async createRule(input: CreateCustomRuleRequest): Promise<CustomRule> {
    const now = this.policyClock()
    const rule: CustomRule = {
      id: `rule_fake_${(this.ruleSequence += 1)}`,
      actionPattern: clone(input.actionPattern),
      mode: input.mode,
      ...(input.note !== undefined ? { note: input.note } : {}),
      createdAt: now,
      updatedAt: now,
    }
    this.rulesByID.set(rule.id, rule)
    return clone(rule)
  }

  async updateRule(
    id: string,
    patch: UpdateCustomRuleRequest,
  ): Promise<CustomRule> {
    const ruleID = requireRuleID(id)
    const rule = this.rulesByID.get(ruleID)
    if (!rule) throw new BackendError("not_found", `Unknown rule: ${ruleID}`)
    if (
      patch.actionPattern === undefined &&
      patch.mode === undefined &&
      patch.note === undefined
    ) {
      throw new BackendError("invalid", "Provide at least one of actionPattern, mode or note")
    }
    if (patch.actionPattern !== undefined) {
      rule.actionPattern = clone(patch.actionPattern) as ActionPattern
    }
    if (patch.mode !== undefined) rule.mode = patch.mode
    if (patch.note !== undefined) {
      if (patch.note === null) delete rule.note
      else rule.note = patch.note
    }
    rule.updatedAt = this.policyClock()
    return clone(rule)
  }

  async deleteRule(id: string): Promise<void> {
    const ruleID = requireRuleID(id)
    if (!this.rulesByID.delete(ruleID)) {
      throw new BackendError("not_found", `Unknown rule: ${ruleID}`)
    }
  }

  /** Raw handoff list for one session; the lifecycle checks the session. */
  protected listHandoffsOf(sessionID: string): SessionHandoff[] {
    return (this.handoffsBySession.get(sessionID) ?? []).map((handoff) => clone(handoff))
  }

  /**
   * Raw mark; answers false when the session/handoff pair is unknown or the
   * handoff is no longer pending (re-marking a handled handoff is a no-op
   * the lifecycle surfaces as `not_found`, mirroring the host).
   */
  protected markHandoffOf(sessionID: string, handoffID: string): boolean {
    const handoff = (this.handoffsBySession.get(sessionID) ?? []).find(
      (entry) => entry.id === handoffID,
    )
    if (!handoff || handoff.status !== "pending") return false
    handoff.status = "handled"
    handoff.handledAt = this.policyClock()
    return true
  }

  /** Fake-mode probe: seeds one pending handoff for a session. */
  seedHandoff(sessionID: string, handoff: SessionHandoff): SessionHandoff {
    const rows = this.handoffsBySession.get(sessionID) ?? []
    rows.push(clone(handoff))
    this.handoffsBySession.set(sessionID, rows)
    return clone(handoff)
  }
}
