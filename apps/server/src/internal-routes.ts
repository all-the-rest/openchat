import type { Hono } from "hono"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { createDocumentsClient } from "@openchat/python-tool/documents-client"
import type { ChatFilesStore } from "./chat-files-store"
import type { AccountStore } from "./account-store"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import type { ArtifactStatFsFn } from "./artifacts-internal"
import { registerArtifactInternalRoute } from "./artifacts-internal"
import { registerArtifactDocumentsInternalRoute } from "./artifacts-documents-internal"
import { registerDocumentsInternalRoute } from "./documents-internal"
import type { EventSource } from "./events-route"
import type { MemoryInvalidator } from "./memory-instructions"
import { registerMemoryInternalRoute } from "./memory-route"
import type { createMemoryStore } from "./memory-store"
import type { createOwnedArtifactDocumentStore } from "./owner-stores"
import type { ArtifactStore } from "./artifacts-store"
import type { SessionOwners } from "./session-owners"

/**
 * The BFF's `/internal/*` MCP surface (#97/#107), split from `routes.ts` for
 * the file-length budget. These routes are called by the MCP sidecars only,
 * authenticated by one internal bearer token each plus the sidecar-signed
 * principal; the stores passed here are the owner-scoped proxies, so a
 * verified principal selects its own directory.
 */
export interface InternalRouteDeps {
  config: EnvConfig
  artifactStore: ArtifactStore
  documentStore: ReturnType<typeof createOwnedArtifactDocumentStore>
  memoryStore: ReturnType<typeof createMemoryStore>
  memoryInvalidator: MemoryInvalidator
  events: EventSource
  /** Injected clock for artifact writes and the principal window. */
  now?: () => number
  statfs?: ArtifactStatFsFn
  fullThreshold?: number
  /** Session → principal registry; a named session must belong to the caller. */
  sessionOwners?: SessionOwners
  /** Account registry; a signed principal must name an enabled account. */
  accounts?: AccountStore
  /** Injected in tests; otherwise built from `DOCUMENTS_URL`/`DOCUMENTS_TOKEN`. */
  documentsClient?: DocumentsClient
  chatFilesStore: ChatFilesStore
  sessionExists: (sessionID: string) => Promise<boolean>
}

export function registerInternalRoutes(app: Hono<AppEnv>, deps: InternalRouteDeps): void {
  registerArtifactDocumentsInternalRoute(app, {
    config: deps.config,
    store: deps.artifactStore,
    documentStore: deps.documentStore,
    events: deps.events,
    now: deps.now,
    sessionOwners: deps.sessionOwners,
    accounts: deps.accounts,
    principalNow: deps.now,
  })
  registerArtifactInternalRoute(app, {
    config: deps.config,
    store: deps.artifactStore,
    accounts: deps.accounts,
    now: deps.now,
    principalNow: deps.now,
    statfs: deps.statfs,
    fullThreshold: deps.fullThreshold,
  })
  registerMemoryInternalRoute(app, {
    config: deps.config,
    store: deps.memoryStore,
    invalidator: deps.memoryInvalidator,
    accounts: deps.accounts,
    principalNow: deps.now,
  })
  registerDocumentsInternalRoute(app, {
    config: deps.config,
    store: deps.artifactStore,
    accounts: deps.accounts,
    sessionOwners: deps.sessionOwners,
    principalNow: deps.now,
    chatFilesStore: deps.chatFilesStore,
    sessionExists: deps.sessionExists,
    documents:
      deps.documentsClient ??
      createDocumentsClient({
        url: deps.config.DOCUMENTS_URL,
        token: deps.config.DOCUMENTS_TOKEN,
      }),
  })
}
