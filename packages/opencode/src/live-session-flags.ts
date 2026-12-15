import type { OpenCodeClient } from "@opencode/client"
import type { SessionInfo } from "@openchat/contracts"
import type { SessionFlags } from "./index"
import { BackendError } from "./errors"
import { normalizeSession } from "./live-normalize"
import { requireSession } from "./live-session-read"

/**
 * Pin/archive flags on the live host (#80). OpenCode sessions have no pin
 * field (`session.update` accepts only title/metadata/permissions/archived):
 * pinning must fail honestly before anything mutates, never half-apply a
 * combined update. Clearing a pin needs no write — the host already reports
 * `pinned: false`. Archive maps onto the host's own `archived` flag.
 */
export async function setSessionFlagsOnHost(
  client: OpenCodeClient,
  workspace: string,
  sessionID: string,
  flags: SessionFlags,
): Promise<SessionInfo> {
  if (flags.pinned === true) {
    throw new BackendError("unsupported", "The OpenCode host has no pinned session flag")
  }
  if (flags.archived === undefined) {
    if (flags.pinned === false) {
      await requireSession(client, sessionID)
      return normalizeSession(await client.session.get({ sessionID }), workspace)
    }
    throw new BackendError("invalid", "At least one of pinned or archived is required")
  }
  await requireSession(client, sessionID)
  try {
    await client.session.update({ sessionID, archived: flags.archived })
    return normalizeSession(await client.session.get({ sessionID }), workspace)
  } catch {
    throw new BackendError("unavailable", "The host did not update the chat flags")
  }
}
