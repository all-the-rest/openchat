import type { OpenCodeClient } from "@opencode/client"
import type { PermissionDecision, PermissionRequest } from "@openchat/contracts"
import { BackendError } from "./errors"
import { truncateChars } from "./hans-sanitize"

type HostRequest = Awaited<ReturnType<OpenCodeClient["permission"]["list"]>>[number]
type GetInput = Parameters<OpenCodeClient["permission"]["get"]>[0]
type ReplyInput = Parameters<OpenCodeClient["permission"]["reply"]>[0]

/**
 * Row bounds mirroring the Hans gate normalization (`hans-gates.ts` keeps
 * ids/tools at the 256-char handoff bound and deep strings at 4096): a
 * live row is bounded the same way, so one malformed host row cannot
 * balloon the queue answer.
 */
const MAX_ID_CHARS = 256
const MAX_ACTION_CHARS = 4096
const MAX_RESOURCES = 20
const MAX_RESOURCE_CHARS = 512

/**
 * The host's `action` is the tool name; `message` describes the request.
 * Every field is code-point capped and `resources` is coerced to an array
 * of strings, so a runtime-malformed row degrades instead of throwing;
 * a null/non-object entry has no degraded form and returns `null` for
 * the caller to drop (one bad row must not fail the whole list).
 */
export function normalizePermissionRequest(entry: HostRequest): PermissionRequest | null {
  if (entry === null || typeof entry !== "object") return null
  const resources = Array.isArray(entry.resources) ? entry.resources : []
  return {
    id: truncateChars(typeof entry.id === "string" ? entry.id : "", MAX_ID_CHARS),
    sessionID: truncateChars(
      typeof entry.sessionID === "string" ? entry.sessionID : "",
      MAX_ID_CHARS,
    ),
    tool: truncateChars(typeof entry.action === "string" ? entry.action : "", MAX_ID_CHARS),
    action: truncateChars(
      typeof entry.message === "string"
        ? entry.message
        : resources.filter((r) => typeof r === "string").join(", "),
      MAX_ACTION_CHARS,
    ),
    resources: resources
      .filter((r): r is string => typeof r === "string")
      .slice(0, MAX_RESOURCES)
      .map((r) => truncateChars(r, MAX_RESOURCE_CHARS)),
  }
}

/**
 * `permission.reply` reports a miss generically, so a pre-read distinguishes
 * the unknown-id case the BFF maps to 404 from a transient host failure.
 */
export async function replyHostPermission(
  client: OpenCodeClient,
  sessionID: string,
  requestID: string,
  decision: PermissionDecision,
): Promise<void> {
  try {
    await client.permission.get({ sessionID, requestID } as GetInput)
  } catch {
    throw new BackendError("not_found", `Unknown permission request: ${requestID}`)
  }
  await client.permission.reply({
    sessionID,
    requestID,
    decision: decision === "deny" ? "reject" : decision,
  } as ReplyInput)
}
