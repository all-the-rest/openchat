import { join } from "node:path"
import type { EventEnvelope } from "@openchat/contracts"
import type { AuthSettings } from "./auth"
import type { AccountStore } from "./account-store"
import type { EnvConfig } from "./env"
import type { SessionOwners } from "./session-owners"
import { usesAccountIdentities } from "./account-auth"
import { resolveOwnerPrincipal } from "./owner-stores"
import { SessionAttentionStore, attentionEvent, completedAssistantID } from "./session-attention-store"

export function createSessionAttentionRuntime(config: EnvConfig, mode: AuthSettings["mode"], accountStore: AccountStore | undefined, owners: SessionOwners) {
  const store = new SessionAttentionStore(join(config.ACCOUNT_STORE_DIR, "attention"))
  const owner = resolveOwnerPrincipal(accountStore, config.OPENCHAT_USER)
  const eligible = (principal: string): boolean => config.BACKEND_MODE !== "hans" ||
    config.HANS_SSO_HEADER.length > 0 || !usesAccountIdentities(mode) || principal === owner
  const observe = (principal: string, event: EventEnvelope): EventEnvelope | undefined => {
    if (!eligible(principal)) return undefined
    const id = event.data.sessionID
    if (typeof id !== "string" || owners.owner(id) !== principal) return undefined
    if (event.type === "session.deleted") {
      store.remove(principal, id)
      owners.forget(id)
      return undefined
    }
    const message = completedAssistantID(event)
    const state = message === undefined ? undefined : store.complete(principal, id, message)
    return state === undefined ? undefined : attentionEvent(id, state)
  }
  return { store, owner, eligible, observe }
}
