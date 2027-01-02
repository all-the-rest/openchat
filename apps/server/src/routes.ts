import { ProjectPresetStore } from "./project-preset-store"
import { registerProjectPresetRoutes } from "./project-preset-routes"
import { registerLifecycleRoutes } from "./session-route-wiring"
import type { SessionAttentionStore } from "./session-attention-store"
import type { Context, Hono } from "hono"
import { join } from "node:path"
import type { ChatBackend } from "@openchat/opencode"
import { FakeHostSwitch, currentHansUser, runWithHansUser } from "@openchat/opencode"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import type { AuthSettings, CredentialVerifier } from "./auth"
import type { AccountStore } from "./account-store"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { registerAuthRoutes } from "./auth-routes"
import type { ProvisionAccount } from "./auth-routes"
import { registerCatalogRoutes, registerFormRoutes, registerPermissionRoutes } from "./completion-routes"
import { registerDurableTextReceiptRoute } from "./durable-text-receipt-route"
import { registerPromptRoute } from "./prompt-route"
import { registerAppsRoutes } from "./apps"
import { registerGoogleRoutes } from "./google"
import { registerEmailRoutes } from "./email-routes"
import { createGoogleServiceFromEnv } from "./google-service-client"
import { registerMcpRoutes } from "./mcp-routes"
import { registerPolicyRoutes } from "./policy-routes"
import { AppsCache } from "./apps-cache"
import type { AppsProbe } from "./apps-cache"
import { registerProviderRoutes } from "./providers"
import { registerArtifactsRoutes } from "./artifacts"
import { registerArtifactDocumentsRoutes } from "./artifacts-documents"
import type { ArtifactStatFsFn } from "./artifacts-internal"
import { registerInternalRoutes } from "./internal-routes"
import { registerInfoRoutes } from "./info-routes"
import { registerChatFilesRoutes } from "./chat-files"
import { registerBrowserRoutes } from "./browser-routes"
import { registerPublishedOutputRoutes } from "./published-output-routes"
import { createMemoryInvalidator } from "./memory-instructions"
import { registerMemoryRoutes } from "./memory-public-route"
import { createMemoryStore } from "./memory-store"
import {
  createOwnedArtifactDocumentStore,
  createOwnedArtifactStore,
  createOwnedMemoryStore,
} from "./owner-stores"
import { registerSearchRoute } from "./search"
import { registerShareRoutes } from "./share-routes"
import { registerShareTargetRoutes } from "./share-target-routes"
import { createShareTargetStore } from "./share-target-store"
import { defaultShareStore } from "./share-store"
import type { ShareStore } from "./share-store"
import { registerEventRoute } from "./events-route"
import { registerPushRoutes } from "./push-routes"
import type { PushRouteDeps } from "./push-routes"
import { registerCompanionRoutes } from "./companion-routes"
import type { CompanionRouteDeps } from "./companion-routes"
import { registerPetsRoutes } from "./pets-routes"
import type { PetsRouteDeps } from "./pets-routes"
import { registerDataDeletionRoutes } from "./data-deletion-route"
import type { DataDeletionRouteDeps } from "./data-deletion-route"
import { ArtifactStore } from "./artifacts-store"
import { ChatFilesStore } from "./chat-files-store"
import type { CompanionStore } from "./companion-store"
import type { PetsStore } from "./pets-store"
import type { PushStore } from "./push-store"
import type { FakePushSender, PushSender } from "./push-sender"
import { registerFakeControlsRoutes } from "./fake-controls"
import { registerFakeHostRoute } from "./fake-host-route"
import type { FixedWindowThrottle, VerificationGate } from "./throttle"
import { registerTranscribeRoute } from "./transcribe"
import { registerTasksRoutes } from "./tasks"
import { registerWorktreeRoutes } from "./worktrees"
import { registerFallbackRoute } from "./fallback-route"
import type { UsageLedger } from "./usage-ledger"
import type { SessionOwners } from "./session-owners"

export interface RouteDeps {
  config: EnvConfig
  backend: ChatBackend
  settings: AuthSettings
  /** The account store: login verifies against it and sessions load from it. */
  accounts?: AccountStore
  /** Session-mode principal merge (#94); delete-all uses it to scope the legacy key. */
  principalMerge?: { target: string; legacy: string[] }
  loginThrottle: FixedWindowThrottle
  /** Per-account login failures; independent of the address bucket. */
  accountThrottle: FixedWindowThrottle
  /** Caps concurrent bcrypt rounds; shared by every login request. */
  verificationGate: VerificationGate
  /** Injected by tests to hold a verification open; defaults to the store. */
  verify?: CredentialVerifier
  /** Downstream account mapping after invite acceptance; optional in isolation. */
  provisionAccount?: ProvisionAccount
  /** Runtime account mirror (#205) triggered after account changes. */
  reconcileAccounts?: import("./account-reconcile").ReconcileAccounts
  promptThrottle: FixedWindowThrottle
  /** Upstream STT deadline; injectable so tests need not wait 30 s. */
  sttTimeoutMs: number
  /** SSE keepalive interval; injectable so tests need not wait 15 s. */
  sseHeartbeatMs: number
  /** Connect/disconnect throttle, per client address. */
  appsActionThrottle: FixedWindowThrottle
  /** Provider connect attempts, per client address. */
  providerConnectThrottle: FixedWindowThrottle
  /** Injected for tests; the default reads `backend.listApps`. */
  appsProbe?: AppsProbe
  /** Pre-built cache, shared by `/api/apps` and `/api/info`. */
  appsCache?: AppsCache
  /** App snapshot cache lifetime; injectable so tests need not wait 10 s. */
  appsCacheMs?: number
  /** Injected clock for the app snapshot cache. */
  appsNow?: () => number
  /** Artifact creation throttle, per client address. */
  artifactsThrottle: FixedWindowThrottle
  /** Documents service client; built from the server-only config by default. */
  documentsClient?: DocumentsClient
  /** Worktree creation throttle, per client address. */
  worktreeThrottle: FixedWindowThrottle
  /** Injected clock for signed artifact URLs. */
  artifactsNow?: () => number
  /** Filesystem probe for the artifact write capacity guard. */
  artifactsStatfs?: ArtifactStatFsFn
  /** Capacity threshold for the artifact write capacity guard. */
  artifactsFullThreshold?: number
  /** How long a prompt waits for a compaction decision; tests shorten it. */
  compactionWaitMs?: number
  /** Fallback engine, resolved policy and the shared usage ledger. */
  fallback?: import("./fallback-engine").FallbackEngine
  chatPolicy: import("@openchat/contracts").TurnPolicy
  /** `FALLBACK_CHAIN_JSON` validation code when the supplied value was rejected. */
  chainInvalidCode?: import("@openchat/contracts").FallbackInvalidReasonCode
  /** Ledger the engine writes and `/api/fallback` reads. */
  usageLedger: UsageLedger
  /** Sticky flag: a turn outcome could not be written to the ledger. */
  ledgerError?: () => boolean
  /** Server-owned merged event stream for the SSE route. */
  events: import("./events-route").EventSource
  attention?: SessionAttentionStore
  attentionEligible?: (principal: string) => boolean
  /** Session → principal registry; a deleted chat is forgotten here too. */
  sessionOwners?: SessionOwners
  /** Ends a disabled principal's SSE hub and push registrations (#187). */
  revokePrincipal?: (principal: string) => void
  /**
   * The account that owns the legacy single-user data (#187). Its memory,
   * artifacts and documents stay in the existing directories; every other
   * account gets an isolated one. Absent means one shared owner (tests).
   */
  ownerPrincipal?: string
  /** Chat share links (#58); app.ts always provides one, tests may omit it. */
  shareStore?: ShareStore
  /** Fixed-line audit sink (Google OAuth outcomes carry no content). */
  warn?: (message: string) => void
  /**
   * Google connect port override (#106). The default selects the internal
   * Google service when `GOOGLE_SERVICE_URL` + `GOOGLE_INTERNAL_TOKEN` are
   * configured, else the backend's own Google surface (fake/Hans).
   */
  google?: import("@openchat/opencode").GoogleConnectPort
  /** Push surface: store, VAPID config and the injected sender. */
  push: PushRouteDeps & { sender: PushSender; fakeSender?: FakePushSender }
  /** Companion surface: BFF record store plus the session/schedule port. */
  companion: CompanionRouteDeps
  /** Pet surface: BFF record/file store with its configured sheet cap. */
  pets: PetsRouteDeps
  /** Delete-all (#109): stores are injected so tests point at temp dirs. */
  memoryStore?: ReturnType<typeof createMemoryStore>
  artifactStore?: ArtifactStore
  chatFilesStore?: ChatFilesStore
  pushStore?: PushStore
  companionStore?: CompanionStore
  petsStore?: PetsStore
  dataDeleteThrottle: FixedWindowThrottle
}

/** Registers every API route; the guards and authentication run before it. */
export function registerRoutes(app: Hono<AppEnv>, deps: RouteDeps): void {
  // One cache for both `/api/apps` and `/api/info`: a page load probes once.
  const appsCache =
    deps.appsCache ??
    new AppsCache({
      probe: deps.appsProbe ?? (() => deps.backend.listApps()),
      ttlMs: deps.appsCacheMs,
      now: deps.appsNow,
    })

  // #187: the owner keeps the legacy directories; every other account gets its
  // own, selected from the authenticated principal of the request.
  const memoryStore =
    deps.memoryStore ??
    createOwnedMemoryStore({
      rootDir: deps.config.MEMORY_DATA_DIR,
      ownerPrincipal: deps.ownerPrincipal,
      maxFactsBytes: deps.config.MEMORY_MAX_FACTS_BYTES,
    })
  const artifactStore =
    deps.artifactStore ??
    createOwnedArtifactStore({
      rootDir: deps.config.ARTIFACTS_DIR,
      ownerPrincipal: deps.ownerPrincipal,
      now: deps.artifactsNow,
    })
  const documentStore = createOwnedArtifactDocumentStore({
    rootDir: deps.config.ARTIFACTS_DIR,
    ownerPrincipal: deps.ownerPrincipal,
    now: deps.artifactsNow,
    artifacts: artifactStore,
  })
  const chatFilesStore =
    deps.chatFilesStore ??
    new ChatFilesStore({
      workspaceDir: deps.config.WORKSPACE_DIR,
      quotaPerChatBytes: deps.config.WORKSPACE_QUOTA_PER_CHAT_BYTES,
      quotaTotalBytes: deps.config.WORKSPACE_QUOTA_TOTAL_BYTES,
      maxFileBytes: deps.config.WORKSPACE_MAX_FILE_BYTES,
    })
  const pushStore = deps.pushStore ?? deps.push.store
  // One instance for the share routes and both deletion paths (#189).
  const shareStore = deps.shareStore ?? defaultShareStore(deps.config.WORKSPACE_DIR)
  const companionStore = deps.companionStore ?? deps.companion.store
  const petsStore = deps.petsStore ?? deps.pets.store
  const memoryInvalidator = createMemoryInvalidator(deps.backend, memoryStore, {
    owners: deps.sessionOwners,
    principal: currentHansUser,
  })

  /**
   * Session ownership for the chat-file routes (#94, slice D): they bypass
   * the host, so the BFF itself must prove the caller owns the chat. The
   * registry answers for every session this process has seen; an unknown id
   * is verified against the caller's own session list - the host scopes that
   * list to the authenticated principal, so a hit proves ownership.
   */
  const canAccessSession = async (c: Context<AppEnv>, sessionID: string): Promise<boolean> => {
    const user = c.get("user")
    const owner = deps.sessionOwners?.owner(sessionID)
    if (owner !== undefined) return owner === user
    try {
      const found = (await deps.backend.listSessions()).some((session) => session.id === sessionID)
      if (found) deps.sessionOwners?.record(sessionID, user)
      return found
    } catch {
      return false
    }
  }

  const projectPresets = new ProjectPresetStore(join(deps.config.ACCOUNT_STORE_DIR, "project-presets"), deps.config.WORKSPACE_DIR)
  registerAuthRoutes(app, { ...deps, clearProjectPresets: principal => projectPresets.clearPrincipal(principal) })
  registerInfoRoutes(app, deps, appsCache)
  registerCatalogRoutes(app, deps.backend)
  registerProviderRoutes(app, {
    backend: deps.backend,
    config: deps.config,
    connectThrottle: deps.providerConnectThrottle,
  })
  registerLifecycleRoutes(app, deps, memoryStore, memoryInvalidator, shareStore)
  registerProjectPresetRoutes(app, deps.config, deps.backend, projectPresets, (principal, epoch) => {
    if (deps.settings.mode === "basic") return true
    const account = deps.accounts?.findById(principal)
    return account !== undefined && !account.disabledAt && account.sessionEpoch === epoch
  })
  registerPromptRoute(app, deps)
  registerDurableTextReceiptRoute(app, deps.config, deps.backend)
  registerFallbackRoute(app, {
    policy: deps.chatPolicy,
    ledger: deps.usageLedger,
    invalidReasonCode: deps.chainInvalidCode,
    ledgerError: deps.ledgerError,
  })
  registerPermissionRoutes(app, deps.backend)
  registerFormRoutes(app, deps.backend)
  registerAppsRoutes(app, {
    backend: deps.backend,
    cache: appsCache,
    config: deps.config,
    actionThrottle: deps.appsActionThrottle,
  })
  registerMcpRoutes(app, {
    backend: deps.backend,
    cache: appsCache,
    config: deps.config,
    actionThrottle: deps.appsActionThrottle,
    ownerPrincipal: deps.ownerPrincipal,
  })
  const googlePort = deps.google ?? createGoogleServiceFromEnv() ?? deps.backend
  registerGoogleRoutes(app, {
    google: googlePort,
    // Synthesis (#288) only when the port is the Hans backend itself — a
    // wired Google service answering `unsupported` stays an honest 501.
    synthesizeNotConfigured:
      googlePort === deps.backend && deps.config.BACKEND_MODE === "hans",
    config: deps.config,
    cache: appsCache,
    warn: deps.warn,
  })
  registerEmailRoutes(app, {
    config: deps.config,
    ownerPrincipal: deps.ownerPrincipal,
  })
  registerPolicyRoutes(app, {
    backend: deps.backend,
    config: deps.config,
    actionThrottle: deps.appsActionThrottle,
  })
  // Static document paths first: the legacy `/api/artifacts/:id` route must
  // never capture `/api/artifacts/documents`.
  const artifactRouteDeps = {
    config: deps.config,
    store: artifactStore,
    createThrottle: deps.artifactsThrottle,
    now: deps.artifactsNow,
    ownerPrincipal: deps.ownerPrincipal,
  }
  registerArtifactDocumentsRoutes(app, { ...artifactRouteDeps, documentStore })
  registerArtifactsRoutes(app, artifactRouteDeps)
  // Internal MCP routes (#97) live in their own module: same stores, plus the
  // account registry and session→principal map that scope each call.
  registerInternalRoutes(app, {
    config: deps.config,
    artifactStore,
    documentStore,
    memoryStore,
    memoryInvalidator,
    events: deps.events,
    now: deps.artifactsNow,
    statfs: deps.artifactsStatfs,
    fullThreshold: deps.artifactsFullThreshold,
    sessionOwners: deps.sessionOwners,
    accounts: deps.accounts,
    documentsClient: deps.documentsClient,
    chatFilesStore,
    // Exact signed HTML/asset operations need owner authority, not a readable share.
    sessionExists: async (id) => {
      if (!deps.backend.listOwnedSessionIDs) return false
      const principal = currentHansUser() ?? (deps.config.HANS_SSO_HEADER ? undefined : deps.ownerPrincipal ?? deps.config.OPENCHAT_USER)
      return principal !== undefined && runWithHansUser(principal, async () => (await deps.backend.listOwnedSessionIDs!()).includes(id))
    },
  })
  registerMemoryRoutes(app, {
    config: deps.config,
    store: memoryStore,
    backends: deps.backend,
    invalidator: memoryInvalidator,
  })
  registerChatFilesRoutes(app, deps.config, chatFilesStore, canAccessSession)
  // Owner browser surface (#221): the Hans port when this host has one, with
  // the same chat-ownership proof as the chat-file routes.
  registerBrowserRoutes(app, { backend: deps.backend, canAccessSession })
  registerPublishedOutputRoutes(app, { backend: deps.backend, canAccessSession })
  // Share links live beside the chat data; only token hashes are persisted.
  registerShareRoutes(app, {
    backend: deps.backend,
    store: shareStore,
    canAccessSession,
  })
  // POST share-target leg (#105): bounded public ingest + one-time authenticated claim.
  registerShareTargetRoutes(app, { store: createShareTargetStore(), trustProxy: deps.config.TRUST_PROXY })
  registerSearchRoute(app, deps.backend)
  registerTranscribeRoute(app, deps)
  registerTasksRoutes(app, { backend: deps.backend })
  registerWorktreeRoutes(app, {
    backend: deps.backend,
    config: deps.config,
    createThrottle: deps.worktreeThrottle,
    workspace: deps.config.WORKSPACE_DIR,
  })
  registerEventRoute(app, deps)
  registerPushRoutes(app, deps.push)
  registerCompanionRoutes(app, deps.companion)
  registerPetsRoutes(app, deps.pets)
  registerDataDeletionRoutes(app, {
    config: deps.config,
    backend: deps.backend,
    memory: memoryStore,
    artifacts: artifactStore,
    chatFiles: chatFilesStore,
    push: pushStore,
    companions: companionStore,
    pets: petsStore,
    forget: (id) => {
      deps.fallback?.forget(id)
      const principal = currentHansUser()
      if (principal) deps.attention?.remove(principal, id)
      deps.sessionOwners?.forget(id)
      // A deleted chat's share links must stop working with it.
      void shareStore.revokeSession(id).catch(() => undefined)
    },
    clearAttention: (principal) => deps.attention?.clearPrincipal(principal),
    clearProjectPresets: (principal) => projectPresets.clearPrincipal(principal),
    throttle: deps.dataDeleteThrottle,
    ownerPrincipal: deps.ownerPrincipal,
    principalMerge: deps.principalMerge,
    warn: deps.warn,
  })
  // Fake mode only; a real host has no outage switch to expose.
  if (deps.config.BACKEND_MODE === "fake") {
    if (deps.backend instanceof FakeHostSwitch) registerFakeHostRoute(app, deps.backend)
    registerFakeControlsRoutes(app, deps.backend, appsCache, deps.push.fakeSender)
  }
}
