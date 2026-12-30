import type { Hono } from "hono"
import { currentHansUser } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { RouteDeps } from "./routes"
import type { createMemoryStore } from "./memory-store"
import type { createMemoryInvalidator } from "./memory-instructions"
import type { ShareStore } from "./share-store"
import { registerSessionAttentionRoutes } from "./session-attention-routes"
import { registerCapabilityRoutes } from "./capability-routes"
import { registerSessionRoutes } from "./sessions"
import { registerBranchRoute } from "./branch-route"

export function registerLifecycleRoutes(app: Hono<AppEnv>, deps: RouteDeps, memoryStore: ReturnType<typeof createMemoryStore>, memoryInvalidator: ReturnType<typeof createMemoryInvalidator>, shareStore: ShareStore): void {
  if (deps.attention) registerSessionAttentionRoutes(app, deps.backend, deps.attention, deps.events,
    (c) => deps.attentionEligible?.(c.get("user")) === true,
  )
  registerCapabilityRoutes(app, deps.config, deps.backend)
  registerSessionRoutes(app, {
    config: deps.config,
    backend: deps.backend,
    memory: { store: memoryStore, invalidator: memoryInvalidator },
    forget: (id) => {
      deps.fallback?.forget(id)
      // A deleted session can never own an event again; its entry would only
      // keep a stale principal alive in the bounded registry.
      const principal = currentHansUser()
      if (principal) deps.attention?.remove(principal, id)
      deps.sessionOwners?.forget(id)
      // Its share links die with it.
      void shareStore.revokeSession(id).catch(() => undefined)
    },
    // Only a session the backend returned to this principal is recorded; a
    // request path alone never claims an owner (#99).
    noteOwner: (id, principal) => deps.sessionOwners?.record(id, principal),
    actionThrottle: deps.appsActionThrottle,
  })
  registerBranchRoute(app, {
    backend: deps.backend,
    noteSession: (id) => memoryInvalidator.noteSession(id),
    noteOwner: (id, principal) => deps.sessionOwners?.record(id, principal),
  })
}
