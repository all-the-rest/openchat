import type { SessionContext, SessionInfo } from "@openchat/contracts"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import type { CreateSessionInput, SessionFlags } from "./index"
import { capabilityCommit, type HansCapabilityPort } from "./hans-capabilities"
import type { Sanitize } from "./hans-sanitize"
import { normalizeSession, normalizeTokenUsage } from "./hans-normalize"
import { requirePathID } from "./hans-policy"
import { asRecord } from "./hans-records"

/**
 * Session-domain Hans operations the facade delegates to: pin/archive flags,
 * pause/resume, plus the fork-boundary and context-read normalizers the
 * facade's own session methods use. Bodies live here so lifecycle writes sit
 * with the session domain instead of a phase surface.
 */

export function requiredSession(raw: unknown, workspace: string, sanitize: Sanitize): SessionInfo {
  const session = normalizeSession(raw, workspace, sanitize)
  if (!session) {
    throw new BackendError("unavailable", "Hans backend returned an invalid session")
  }
  return session
}

/**
 * PATCHes only the flags the caller set; Hans rejects unknown fields and
 * non-boolean values with its fixed 400, which the client maps to
 * `invalid`. The response row is normalized like every session read. Agent
 * tracking stays with the prompt/list paths: a flags write cannot change
 * the session's agent, so there is nothing new to learn from its response.
 */
export async function setHansSessionFlags(
  client: HansClient,
  workspace: string,
  sessionID: string,
  flags: SessionFlags,
): Promise<SessionInfo> {
  // Dot-segment/empty ids are rejected before interpolation, as in pause:
  // `".."` would collapse the path onto `/api/sessions` itself.
  const sessionPath = requirePathID(sessionID, "A session id is required")
  const body: Record<string, unknown> = {}
  if (flags.pinned !== undefined) body.pinned = flags.pinned
  if (flags.archived !== undefined) body.archived = flags.archived
  if (Object.keys(body).length === 0) {
    throw new BackendError("invalid", "At least one of pinned or archived is required")
  }
  const raw = await client.requestJson<unknown>(
    "PATCH",
    `/api/sessions/${encodeURIComponent(sessionPath)}`,
    body,
  )
  const session = normalizeSession(raw, workspace, client.sanitize)
  if (!session) {
    throw new BackendError("unavailable", "Hans backend returned an invalid session")
  }
  return session
}

async function sessionPausedCall(
  client: HansClient,
  workspace: string,
  sessionID: string,
  action: "pause" | "resume",
): Promise<SessionInfo> {
  // Dot-segment/empty ids are rejected before interpolation: `".."` would
  // collapse the path onto `/api/pause` instead of one session's pause.
  const sessionPath = requirePathID(sessionID, "A session id is required")
  const raw = await client.requestJson<unknown>(
    "POST",
    `/api/sessions/${encodeURIComponent(sessionPath)}/${action}`,
    {},
  )
  const session = normalizeSession(raw, workspace, client.sanitize)
  if (!session) {
    throw new BackendError("unavailable", "Hans backend returned an invalid session")
  }
  return session
}

/**
 * Pause/resume (#65): Hans takes an empty object body (any field is a
 * strict 400) and answers the session row; both directions are idempotent
 * on the host. While paused, Hans refuses new turns with its fixed 409,
 * which the client already maps to `conflict` ("session is paused").
 */
export async function pauseHansSession(
  client: HansClient,
  workspace: string,
  sessionID: string,
): Promise<SessionInfo> {
  return sessionPausedCall(client, workspace, sessionID, "pause")
}

export async function resumeHansSession(
  client: HansClient,
  workspace: string,
  sessionID: string,
): Promise<SessionInfo> {
  return sessionPausedCall(client, workspace, sessionID, "resume")
}

/**
 * Hans context read mapped to the two-field contract. The host's `streaming`
 * flag (Hans `agent.is_busy`) or the adapter's local active run marks the
 * session busy; non-boolean host values are treated as false.
 */
export function normalizeSessionContext(
  raw: unknown,
  localStreaming: boolean,
): SessionContext {
  const record = asRecord(raw)
  const hostStreaming =
    typeof record?.streaming === "boolean" ? record.streaming : false
  return {
    usage: normalizeTokenUsage(record?.usage),
    streaming: hostStreaming || localStreaming,
  }
}

/** Validates the contract's string boundary into Hans' positive integer id. */
export function forkBeforeMessageId(beforeMessageID: string): number {
  const trimmed = beforeMessageID.trim()
  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new BackendError(
      "invalid",
      "Hans fork boundaries must be positive integer message ids",
    )
  }
  return parsed
}

/** Create native selection in the same Hans transaction, never as a later PATCH. */
export async function createHansSession(
  client: HansClient,
  workspace: string,
  capabilities: HansCapabilityPort,
  input: CreateSessionInput,
): Promise<{ raw: unknown; session: SessionInfo }> {
  // Hans owns its workspace; arbitrary directory paths are not passed.
  const body: Record<string, unknown> = {}
  if (input.title !== undefined) body.title = input.title
  if (input.agent !== undefined) body.agent = input.agent
  if (input.model !== undefined) body.model = input.model
  if (input.capabilities !== undefined) body.capabilities = await capabilities.prepareCreate(input.capabilities, input.model)
  const raw = await client.requestJson<unknown>("POST", "/api/sessions", body)
  const session = normalizeSession(raw, workspace, client.sanitize)
  if (!session) throw new BackendError("unavailable", "Hans backend returned an invalid session")
  if (input.capabilities !== undefined) {
    const commit = capabilityCommit(raw)
    if (commit.revision !== 1) throw new BackendError("unavailable", "Hans returned invalid initial capability revision")
    session.capabilities = commit
  }
  return { raw, session }
}
