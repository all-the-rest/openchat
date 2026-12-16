import type {
  AgentInstructions,
  CreateCustomRuleRequest,
  CustomRule,
  PendingApprovalsResponse,
  SessionInfo,
  UpdateCustomRuleRequest,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const sessionPath = (sessionID: string) => `/api/sessions/${encodeURIComponent(sessionID)}`
const agentPath = (agentID: string) => `/api/agents/${encodeURIComponent(agentID)}`
const rulePath = (id: string) => `/api/rules/${encodeURIComponent(id)}`

/**
 * Owner-policy endpoints (#73): the cross-session approval queue, per-agent
 * custom instructions, custom-rule CRUD, session handoffs and session
 * pause/resume. Mutation answers carry the host's refreshed row, so callers
 * replace local state from the host answer instead of guessing; a host
 * without the surface answers `501` and the callers withdraw the affordance.
 */
export function policyEndpoints(request: Request) {
  return {
    /** Pending permissions and handoffs across the bounded recent chats. */
    pendingApprovals(): Promise<PendingApprovalsResponse> {
      return request<PendingApprovalsResponse>("/api/permissions")
    },

    /** Standing instructions of one agent; empty text when none were set. */
    agentInstructions(agentID: string): Promise<AgentInstructions> {
      return request<AgentInstructions>(`${agentPath(agentID)}/instructions`)
    },

    /** Stores one agent's instructions (blank clears); answers the stored text. */
    putAgentInstructions(agentID: string, instructions: string): Promise<AgentInstructions> {
      return request<AgentInstructions>(`${agentPath(agentID)}/instructions`, {
        method: "PUT",
        body: JSON.stringify({ instructions }),
      })
    },

    /** All custom rules of the owner, oldest first. */
    async listRules(): Promise<CustomRule[]> {
      const body = await request<unknown>("/api/rules")
      return Array.isArray(body) ? (body as CustomRule[]) : []
    },

    /** Creates one rule; the BFF answers the stored row. */
    createRule(input: CreateCustomRuleRequest): Promise<CustomRule> {
      return request<CustomRule>("/api/rules", {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    /** Partially updates one rule (`note: null` clears the note). */
    updateRule(id: string, patch: UpdateCustomRuleRequest): Promise<CustomRule> {
      return request<CustomRule>(rulePath(id), {
        method: "PATCH",
        body: JSON.stringify(patch),
      })
    },

    /** Deletes one rule; the BFF answers `{ ok: true }`. */
    deleteRule(id: string): Promise<void> {
      return request<void>(rulePath(id), {
        method: "DELETE",
        body: JSON.stringify({}),
      })
    },

    /** Marks one handoff handled; the BFF answers `{ ok: true }`. */
    markHandoffHandled(sessionID: string, handoffID: string): Promise<void> {
      return request<void>(
        `${sessionPath(sessionID)}/handoffs/${encodeURIComponent(handoffID)}`,
        { method: "PATCH", body: JSON.stringify({ status: "handled" }) },
      )
    },

    /** Pauses one chat and answers the refreshed row. */
    pauseSession(sessionID: string): Promise<SessionInfo> {
      return request<SessionInfo>(`${sessionPath(sessionID)}/pause`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Resumes one paused chat and answers the refreshed row. */
    resumeSession(sessionID: string): Promise<SessionInfo> {
      return request<SessionInfo>(`${sessionPath(sessionID)}/resume`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },
  }
}
