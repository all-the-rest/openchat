import type { Hono } from "hono"
import type { ChatBackend } from "@openchat/opencode"
import { FakeHostSwitch } from "@openchat/opencode"
import { loginRequestSchema } from "@openchat/contracts"
import type { LoginResponse } from "@openchat/contracts"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { createDocumentsClient } from "@openchat/python-tool/documents-client"
import {
  clearSessionCookie,
  sessionCookie,
  verifyCredentials,
} from "./auth"
import type { AuthSettings, CredentialVerifier } from "./auth"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { clientAddress } from "./middleware"
import { registerCatalogRoutes, registerFormRoutes, registerPermissionRoutes } from "./completion-routes"
import { registerSessionRoutes } from "./sessions"
import { registerPromptRoute } from "./prompt-route"
import { registerAppsRoutes } from "./apps"
import { registerGoogleRoutes } from "./google"
import { createGoogleServiceFromEnv } from "./google-service-client"
import { registerMcpRoutes } from "./mcp-routes"
import { registerPolicyRoutes } from "./policy-routes"
import { AppsCache } from "./apps-cache"
import type { AppsProbe } from "./apps-cache"
import { registerProviderRoutes } from "./providers"
import { registerArtifactsRoutes } from "./artifacts"
import { registerArtifactDocumentsRoutes } from "./artifacts-documents"
import { registerArtifactDocumentsInternalRoute } from "./artifacts-documents-internal"
import type { ArtifactStatFsFn } from "./artifacts-internal"
import { registerArtifactInternalRoute } from "./artifacts-internal"
import { registerDocumentsInternalRoute } from "./documents-internal"
import { registerInfoRoutes } from "./info-routes"
import { registerChatFilesRoutes } from "./chat-files"
import { createMemoryInvalidator } from "./memory-instructions"
import { registerMemoryInternalRoute } from "./memory-route"
import { registerMemoryRoutes } from "./memory-public-route"
import { createMemoryStore } from "./memory-store"
import { registerCodeRoutes } from "./code"
import type { CodeProbe } from "./code"
import { registerSearchRoute } from "./search"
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
import { registerBranchRoute } from "./branch-route"
import type { UsageLedger } from "./usage-ledger"

/** Fixed `Retry-After` for a login rejected by the concurrency gate. */
export const LOGIN_BUSY_RETRY_AFTER_SECONDS = 1

export interface RouteDeps {
  config: EnvConfig
  backend: ChatBackend
  settings: AuthSettings
  loginThrottle: FixedWindowThrottle
  /** Caps concurrent bcrypt rounds; shared by every login request. */
  verificationGate: VerificationGate
  /** Injected by tests to hold a verification open; defaults to bcrypt. */
  verify?: CredentialVerifier
  promptThrottle: FixedWindowThrottle
  /** Upstream STT deadline; injectable so tests need not wait 30 s. */
  sttTimeoutMs: number
  /** SSE keepalive interval; injectable so tests need not wait 15 s. */
  sseHeartbeatMs: number
  /** Ticket mint throttle, per client address. */
  codeTicketThrottle: FixedWindowThrottle
  codeProbe?: CodeProbe
  codeStatusCacheMs?: number
  codeNow?: () => number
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

function registerAuthRoutes(app: Hono<AppEnv>, deps: RouteDeps): void {
  const { config, settings, loginThrottle, verificationGate } = deps
  const verify = deps.verify ?? verifyCredentials

  app.post("/api/auth/login", async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = loginRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }

    const address = clientAddress(c, config.TRUST_PROXY)
    const throttle = loginThrottle.check(address)
    if (throttle.limited) {
      c.header("Retry-After", String(throttle.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }

    // Every attempt is counted before the password check, so a parallel burst
    // cannot all reach bcrypt while the budget still reads empty. A success
    // resets the bucket, exactly as before: a successful attempt therefore does
    // not stay counted for the rest of the window, it clears the failures in
    // front of it. An address that never succeeds is blocked on the attempt
    // after its tenth inside the window, whether that attempt was cheap or not.
    loginThrottle.record(address)
    if (!verificationGate.tryAcquire()) {
      c.header("Retry-After", String(LOGIN_BUSY_RETRY_AFTER_SECONDS))
      return jsonError(c, 429, "server_busy", "Too many concurrent login attempts")
    }

    let user: string | null
    try {
      user = await verify(parsed.data.user, parsed.data.password, settings)
    } finally {
      // Also runs when bcrypt throws on a malformed hash, so a bad row in the
      // environment cannot wedge the gate shut.
      verificationGate.release()
    }
    if (!user) {
      return jsonError(c, 401, "invalid_credentials", "Invalid user or password")
    }
    loginThrottle.reset(address)
    if (config.AUTH_MODE === "session") {
      c.header("Set-Cookie", sessionCookie(settings))
    }
    return c.json({ user } satisfies LoginResponse)
  })

  app.get("/api/auth/me", (c) =>
    c.json({ user: c.get("user") } satisfies LoginResponse),
  )

  app.post("/api/auth/logout", (c) => {
    c.header("Set-Cookie", clearSessionCookie(settings))
    return c.body(null, 204)
  })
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

  const memoryStore =
    deps.memoryStore ??
    createMemoryStore({
      dir: deps.config.MEMORY_DATA_DIR,
      maxFactsBytes: deps.config.MEMORY_MAX_FACTS_BYTES,
    })
  const artifactStore =
    deps.artifactStore ??
    new ArtifactStore({ dir: deps.config.ARTIFACTS_DIR, now: deps.artifactsNow })
  const chatFilesStore =
    deps.chatFilesStore ??
    new ChatFilesStore({
      workspaceDir: deps.config.WORKSPACE_DIR,
      quotaPerChatBytes: deps.config.WORKSPACE_QUOTA_PER_CHAT_BYTES,
      quotaTotalBytes: deps.config.WORKSPACE_QUOTA_TOTAL_BYTES,
      maxFileBytes: deps.config.WORKSPACE_MAX_FILE_BYTES,
    })
  const pushStore = deps.pushStore ?? deps.push.store
  const companionStore = deps.companionStore ?? deps.companion.store
  const petsStore = deps.petsStore ?? deps.pets.store
  const memoryInvalidator = createMemoryInvalidator(deps.backend, memoryStore)

  registerAuthRoutes(app, deps)
  registerInfoRoutes(app, deps, appsCache)
  registerCatalogRoutes(app, deps.backend)
  registerProviderRoutes(app, {
    backend: deps.backend,
    config: deps.config,
    connectThrottle: deps.providerConnectThrottle,
  })
  registerSessionRoutes(app, {
    config: deps.config,
    backend: deps.backend,
    memory: { store: memoryStore, invalidator: memoryInvalidator },
    forget: (id) => deps.fallback?.forget(id),
    actionThrottle: deps.appsActionThrottle,
  })
  registerBranchRoute(app, { backend: deps.backend, noteSession: (id) => memoryInvalidator.noteSession(id) })
  registerPromptRoute(app, deps)
  registerFallbackRoute(app, {
    policy: deps.chatPolicy,
    ledger: deps.usageLedger,
    invalidReasonCode: deps.chainInvalidCode,
    ledgerError: deps.ledgerError,
  })
  registerPermissionRoutes(app, deps.backend)
  registerFormRoutes(app, deps.backend)
  registerCodeRoutes(app, {
    config: deps.config,
    ticketThrottle: deps.codeTicketThrottle,
    probe: deps.codeProbe,
    statusCacheMs: deps.codeStatusCacheMs,
    now: deps.codeNow,
  })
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
  })
  registerGoogleRoutes(app, {
    google: deps.google ?? createGoogleServiceFromEnv() ?? deps.backend,
    config: deps.config,
    cache: appsCache,
    warn: deps.warn,
  })
  registerPolicyRoutes(app, {
    backend: deps.backend,
    config: deps.config,
    actionThrottle: deps.appsActionThrottle,
  })
  // Static document paths first: the legacy `/api/artifacts/:id` route must
  // never capture `/api/artifacts/documents`.
  registerArtifactDocumentsRoutes(app, {
    config: deps.config,
    store: artifactStore,
    createThrottle: deps.artifactsThrottle,
    now: deps.artifactsNow,
  })
  registerArtifactsRoutes(app, {
    config: deps.config,
    store: artifactStore,
    createThrottle: deps.artifactsThrottle,
    now: deps.artifactsNow,
  })
  registerArtifactDocumentsInternalRoute(app, {
    config: deps.config,
    store: artifactStore,
    events: deps.events,
    now: deps.artifactsNow,
  })
  registerArtifactInternalRoute(app, {
    config: deps.config,
    now: deps.artifactsNow,
    statfs: deps.artifactsStatfs,
    fullThreshold: deps.artifactsFullThreshold,
  })
  registerMemoryInternalRoute(app, {
    config: deps.config,
    store: memoryStore,
    invalidator: memoryInvalidator,
  })
  registerDocumentsInternalRoute(app, {
    config: deps.config,
    store: artifactStore,
    documents:
      deps.documentsClient ??
      createDocumentsClient({
        url: deps.config.DOCUMENTS_URL,
        token: deps.config.DOCUMENTS_TOKEN,
      }),
  })
  registerMemoryRoutes(app, {
    config: deps.config,
    store: memoryStore,
    backends: deps.backend,
    invalidator: memoryInvalidator,
  })
  registerChatFilesRoutes(app, deps.config, chatFilesStore)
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
    forget: (id) => deps.fallback?.forget(id),
    throttle: deps.dataDeleteThrottle,
    warn: deps.warn,
  })
  // Fake mode only; the live adapter has no outage switch to expose.
  if (deps.config.BACKEND_MODE === "fake") {
    if (deps.backend instanceof FakeHostSwitch) registerFakeHostRoute(app, deps.backend)
    registerFakeControlsRoutes(app, deps.backend, appsCache, deps.push.fakeSender)
  }
}
