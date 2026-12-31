import { SessionAttentionStore, attentionEvent, completedAssistantID } from "./session-attention-store"
import { join } from "node:path"
import { Hono } from "hono"
import { BackendError, HansBackend } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AuthSettings, CredentialVerifier, SessionAccount } from "./auth"
import { usesAccountIdentities } from "./account-auth"
import type { AccountStore } from "./account-store"
import { APPS_ACTION_LIMIT, APPS_ACTION_WINDOW_MS } from "./apps"
import { AppsCache } from "./apps-cache"
import type { AppsProbe } from "./apps-cache"
import { ARTIFACT_CREATE_LIMIT, ARTIFACT_CREATE_WINDOW_MS } from "./artifacts"
import type { ArtifactStatFsFn } from "./artifacts-internal"
import { COMPANION_DIR_NAME, createCompanionStore } from "./companion-store"
import type { CompanionStore } from "./companion-store"
import { DATA_DELETE_LIMIT, DATA_DELETE_WINDOW_MS } from "./data-deletion-route"
import type { ArtifactStore } from "./artifacts-store"
import type { ChatFilesStore } from "./chat-files-store"
import { createMemoryStore } from "./memory-store"
import { PETS_DIR_NAME, createPetsStore } from "./pets-store"
import type { PetsStore } from "./pets-store"
import type { EnvConfig } from "./env"
import { createHeaderSignup } from "./header-signup"
import { jsonError } from "./http"
import {
  authSettings,
  registerAuthentication,
  registerRequestGuards,
} from "./middleware"
import { PROVIDER_CONNECT_LIMIT, PROVIDER_CONNECT_WINDOW_MS } from "./providers"
import { resolveOwnerPrincipal } from "./owner-stores"
import type { PushStore } from "./push-store"
import type { FakePushSender, PushSender } from "./push-sender"
import { createPushWiring } from "./push-wiring"
import { registerRoutes } from "./routes"
import { SSE_HEARTBEAT_MS } from "./sse"
import { FixedWindowThrottle, VerificationGate } from "./throttle"
import { STT_TIMEOUT_MS } from "./transcribe"
import { WORKTREE_CREATE_LIMIT, WORKTREE_CREATE_WINDOW_MS } from "./worktrees"
import { UsageLedger } from "./usage-ledger"
import { FallbackEngine } from "./fallback-engine"
import { FallbackChainError, resolveChatPolicy, validateChainJson } from "./fallback-config"
import { createPrincipalRevoker, PrincipalEvents } from "./principal-events"
import { SessionOwners } from "./session-owners"
import type { TurnPolicy } from "@openchat/contracts"

export const SERVER_VERSION = "3.2.1"

/** Per-address prompt budget: 30 accepted prompts in a rolling 60 s window. */
export const PROMPT_LIMIT = 30
export const PROMPT_WINDOW_MS = 60_000

export interface AppOptions {
  config: EnvConfig
  backend: ChatBackend
  version?: string
  /** Upstream STT deadline in milliseconds; tests shorten it. */
  sttTimeoutMs?: number
  /** SSE keepalive interval in milliseconds; tests shorten it. */
  sseHeartbeatMs?: number
  /** App surface probe; injected so tests need not use the backend. */
  appsProbe?: AppsProbe
  /** Pre-built app cache; the default shares one instance across the routes. */
  appsCache?: AppsCache
  /** App snapshot cache lifetime in milliseconds; tests shorten it. */
  appsCacheMs?: number
  /** Clock for the app snapshot cache; tests advance it. */
  appsNow?: () => number
  /** App action throttle; tests inject a clock-bound instance. */
  appsActionThrottle?: FixedWindowThrottle
  /** Provider connect throttle; tests inject a clock-bound instance. */
  providerConnectThrottle?: FixedWindowThrottle
  /** Artifact creation throttle; tests inject a clock-bound instance. */
  artifactsThrottle?: FixedWindowThrottle
  /** Worktree creation throttle; tests inject a clock-bound instance. */
  worktreeThrottle?: FixedWindowThrottle
  /** Clock for signed artifact URLs; tests advance it. */
  artifactsNow?: () => number
  /** Documents service client; injected so tests need no LibreOffice service. */
  documentsClient?: import("@openchat/python-tool/documents-client").DocumentsClient
  /** Filesystem probe for the artifact write capacity guard; injectable in tests. */
  artifactsStatfs?: ArtifactStatFsFn
  /** Capacity threshold for the artifact write guard; injectable in tests. */
  artifactsFullThreshold?: number
  /** Google connect port override (#106); defaults to the internal service when configured. */
  google?: import("@openchat/opencode").GoogleConnectPort
  /** Shared auth settings; the node adapter injects the instance it pre-authenticates with. */
  authSettings?: AuthSettings
  /** The account store: required for login and session checks, absent in Basic mode. */
  accountStore?: AccountStore
  /**
   * Session-mode principal merge (#94): rows under every `legacy` principal
   * were merged into `target`. The notifier treats the account as authoritative
   * (session mode only), and delete-all clears the legacy keys only for that
   * target (or in Basic mode, where the caller is one of the legacy principals).
   */
  principalMerge?: { target: string; legacy: string[] }
  /** Login throttle; injected so the node adapter shares the middleware bucket. */
  loginThrottle?: FixedWindowThrottle
  /** Per-account login throttle; tests inject a clock-bound instance. */
  accountThrottle?: FixedWindowThrottle
  /** Credential verifier; tests inject one they can hold open. */
  verify?: CredentialVerifier
  /** Downstream account mapping after invite acceptance; optional in isolation. */
  provisionAccount?: import("./auth-routes").ProvisionAccount
  /** Runtime account mirror (#205), triggered after account changes; optional. */
  reconcileAccounts?: import("./account-reconcile").ReconcileAccounts
  /** Login concurrency gate; tests shrink it to one permit. */
  verificationGate?: VerificationGate
  /** Bounded wait for a compaction decision before a prompt; tests shorten it. */
  compactionWaitMs?: number
  /** Injected fallback engine; tests supply one with a stubbed ledger. */
  fallback?: FallbackEngine
  /** Injected resolved chat policy; tests narrow the chain. */
  chatPolicy?: TurnPolicy
  /** Ledger `/api/fallback` reads; tests point it at a temp directory. */
  usageLedger?: UsageLedger
  /** Boot warning sink; tests capture it, production defaults to `console.warn`. */
  warn?: (message: string) => void
  /** Push store and sender; tests point these at a temp dir / in-process sender. */
  pushStore?: PushStore
  pushSender?: PushSender
  /** Share-link store; tests point it at a temp dir (#189). */
  shareStore?: import("./share-store").ShareStore
  /** Companion store; tests point it at a temp dir. */
  companionStore?: CompanionStore
  /** Pet store; tests point it at a temp dir. */
  petsStore?: PetsStore
  /** Delete-all stores; tests inject the same instances the routes use. */
  memoryStore?: ReturnType<typeof createMemoryStore>
  artifactStore?: ArtifactStore
  chatFilesStore?: ChatFilesStore
  /** Delete-all throttle; tests inject a clock-bound instance. */
  dataDeleteThrottle?: FixedWindowThrottle
  /** Session-owner registry; the node adapter seeds it from the boot audit. */
  sessionOwners?: SessionOwners
  /** Enabled accounts whose event hubs start at boot (#99); requests warm the rest. */
  warmPrincipals?: string[]
}

export interface AppVariables {
  /** The principal: account id in session mode, env user in basic mode. */
  user: string
  /** The loaded account in session mode; absent in basic mode. */
  account?: SessionAccount
}

/**
 * Values the node adapter passes per request. `remoteAddress` is the socket
 * peer, not a client header, so it cannot be spoofed.
 */
export interface AppBindings {
  remoteAddress?: string
}

export type AppEnv = { Bindings: AppBindings; Variables: AppVariables }

export function createApp(
  options: AppOptions,
): Hono<AppEnv> & { stop(): void; sessionOwners: SessionOwners } {
  const { config, backend } = options
  const version = options.version ?? SERVER_VERSION
  const settings = options.authSettings ?? authSettings(config)
  const accountStore = options.accountStore
  const loginThrottle = options.loginThrottle ?? new FixedWindowThrottle()
  const accountThrottle = options.accountThrottle ?? new FixedWindowThrottle()
  const verificationGate = options.verificationGate ?? new VerificationGate()
  // JIT signup from the gate's group claim (#204). Inert unless header mode
  // has an account store and AUTH_SIGNUP_GROUP names a group.
  const headerSignup = accountStore
    ? createHeaderSignup({
        accounts: accountStore,
        settings,
        config,
        loginThrottle,
        verificationGate,
        provisionAccount: options.provisionAccount,
        reconcileAccounts: options.reconcileAccounts,
      })
    : undefined
  const promptThrottle = new FixedWindowThrottle({
    limit: options.config.PROMPT_THROTTLE_LIMIT,
    windowMs: PROMPT_WINDOW_MS,
  })
  const appsActionThrottle =
    options.appsActionThrottle ??
    new FixedWindowThrottle({
      limit: APPS_ACTION_LIMIT,
      windowMs: APPS_ACTION_WINDOW_MS,
    })
  const providerConnectThrottle =
    options.providerConnectThrottle ??
    new FixedWindowThrottle({
      limit: PROVIDER_CONNECT_LIMIT,
      windowMs: PROVIDER_CONNECT_WINDOW_MS,
    })
  const artifactsThrottle =
    options.artifactsThrottle ??
    new FixedWindowThrottle({
      limit: ARTIFACT_CREATE_LIMIT,
      windowMs: ARTIFACT_CREATE_WINDOW_MS,
    })
  const worktreeThrottle =
    options.worktreeThrottle ??
    new FixedWindowThrottle({
      limit: WORKTREE_CREATE_LIMIT,
      windowMs: WORKTREE_CREATE_WINDOW_MS,
    })
  const dataDeleteThrottle =
    options.dataDeleteThrottle ??
    new FixedWindowThrottle({
      limit: DATA_DELETE_LIMIT,
      windowMs: DATA_DELETE_WINDOW_MS,
    })
  // Model fallback: the ledger is cheap and side-effect-free at construction;
  // an invalid chain JSON only disables fallback rather than failing boot.
  const warn = options.warn ?? ((message: string) => console.warn(`[openchat] ${message}`))
  let chain: ReturnType<typeof validateChainJson> = []
  /** Stable code for the settings page; the readable reason stays in the log. */
  let chainInvalidCode: import("@openchat/contracts").FallbackInvalidReasonCode | undefined
  if (config.FALLBACK_CHAIN_JSON.trim() !== "") {
    try {
      chain = validateChainJson(config.FALLBACK_CHAIN_JSON)
    } catch (error) {
      // One boot warning, with the validation message only: the raw value can
      // carry credentials or private endpoints and never belongs in a log.
      const reason = error instanceof Error ? error.message : "unknown validation error"
      chainInvalidCode = error instanceof FallbackChainError ? error.code : "chain_shape"
      warn(`FALLBACK_CHAIN_JSON is invalid; fallback stays disabled: ${reason}`)
    }
  }
  const chatPolicy = options.chatPolicy ?? resolveChatPolicy({
    chain,
    paidDailyTurns: config.FALLBACK_PAID_DAILY_TURNS,
    contextSoftCap: config.CHAT_CONTEXT_SOFT_CAP,
  })
  // One ledger for both the engine's writes and the settings read, so the
  // reported counters are the ones the paid cap is checked against.
  const usageLedger = options.usageLedger ?? new UsageLedger({ directory: config.FALLBACK_USAGE_DIR })
  const fallback = options.fallback ?? new FallbackEngine({
    backend,
    ledger: usageLedger,
    warn,
  })
  // Push shares each principal's event stream, so a closed browser tab does
  // not stop notifications. Without VAPID a live host disables it honestly;
  // fake mode gets a deterministic in-process sender for E2E.
  const { store: pushStore, sender: pushSender, fakeSender } = createPushWiring(config, options)
  const companionStore =
    options.companionStore ??
    createCompanionStore({ dir: join(config.WORKSPACE_DIR, "chats", COMPANION_DIR_NAME) })
  const petsStore =
    options.petsStore ??
    createPetsStore({
      dir: join(config.WORKSPACE_DIR, "chats", PETS_DIR_NAME),
      maxPerUser: config.PETS_MAX_PER_USER,
      maxSheetBytes: config.PETS_MAX_SHEET_BYTES,
      maxBytesPerUser: config.PETS_MAX_BYTES_PER_USER,
    })

  // Session ownership routes BFF-authored events (document receipts) to the
  // right principal; the node adapter seeds it and requests refresh it.
  const sessionOwners = options.sessionOwners ?? new SessionOwners()

  // One hub per principal, created in that principal's identity context: its
  // Hans stream and fallback retries then run as that user (#99), and the SSE
  // route forwards only that user's merged stream.
  const attention = new SessionAttentionStore(join(config.ACCOUNT_STORE_DIR, "attention"))
  const attentionOwner = resolveOwnerPrincipal(accountStore, config.OPENCHAT_USER)
  const attentionEligible = (principal: string): boolean => config.BACKEND_MODE !== "hans" ||
    config.HANS_SSO_HEADER.length > 0 || !usesAccountIdentities(settings.mode) || principal === attentionOwner
  const principalEvents = new PrincipalEvents({
    backend,
    engine: fallback,
    owners: sessionOwners,
    hostEvent: (principal, event) => {
      if (!attentionEligible(principal)) return undefined
      const id = event.data.sessionID
      if (typeof id !== "string" || sessionOwners.owner(id) !== principal) return undefined
      if (event.type === "session.deleted") {
        attention.remove(principal, id)
        sessionOwners.forget(id)
        return undefined
      }
      const message = completedAssistantID(event)
      const state = message === undefined ? undefined : attention.complete(principal, id, message)
      return state === undefined ? undefined : attentionEvent(id, state)
    },
    // Basic mode authenticates as the legacy principal: suppressing it there
    // would silence the very user the rollback logs in as.
    push:
      config.VAPID_PUBLIC_KEY || fakeSender
        ? {
            store: pushStore,
            sender: pushSender,
            mergedPrincipal: usesAccountIdentities(settings.mode) ? options.principalMerge : undefined,
          }
        : undefined,
    warn,
  })

  const app = new Hono<AppEnv>()

  app.onError((error, c) => {
    if (error instanceof BackendError) {
      // Status table: not_found 404, conflict 409, invalid 400,
      // unsupported 501, unavailable 502. An unknown code stays a 400.
      const status =
        error.code === "not_found"
          ? 404
          : error.code === "conflict"
            ? 409
            : error.code === "invalid"
              ? 400
              : error.code === "unsupported"
                ? 501
                : error.code === "unavailable"
                  ? 502
                  : 400
      // 501 is a valid HTTP status but not in the shared `jsonError` union;
      // build the same body here so an unsupported capability stays a 501.
      if (status === 501) {
        return c.json({ error: { code: error.code, message: error.message } }, 501)
      }
      return jsonError(c, status, error.code, error.message)
    }
    return jsonError(c, 500, "internal_error", "Unexpected server error")
  })

  app.get("/healthz", (c) =>
    c.json({ ok: true, mode: config.BACKEND_MODE, version }),
  )

  registerRequestGuards(app)
  registerAuthentication(app, settings, {
    config,
    loginThrottle,
    accounts: accountStore,
    headerSignup,
    // Hubs are lazy: an authenticated request is the signal that this
    // principal is (again) active, and the SSE route needs the hub ready.
    ensurePrincipal: (principal) => principalEvents.ensure(principal),
  })
  registerRoutes(app, {
    config,
    backend,
    settings,
    accounts: accountStore,
    principalMerge: options.principalMerge,
    loginThrottle,
    accountThrottle,
    verificationGate,
    verify: options.verify,
    provisionAccount: options.provisionAccount,
    reconcileAccounts: options.reconcileAccounts,
    promptThrottle,
    sttTimeoutMs: options.sttTimeoutMs ?? STT_TIMEOUT_MS,
    sseHeartbeatMs: options.sseHeartbeatMs ?? SSE_HEARTBEAT_MS,
    appsActionThrottle,
    providerConnectThrottle,
    appsProbe: options.appsProbe,
    appsCache: options.appsCache,
    appsCacheMs: options.appsCacheMs,
    appsNow: options.appsNow,
    artifactsThrottle,
    documentsClient: options.documentsClient,
    worktreeThrottle,
    artifactsNow: options.artifactsNow,
    artifactsStatfs: options.artifactsStatfs,
    artifactsFullThreshold: options.artifactsFullThreshold,
    compactionWaitMs: options.compactionWaitMs,
    fallback,
    chatPolicy,
    chainInvalidCode,
    usageLedger,
    ledgerError: () => fallback.ledgerError?.() === true,
    events: principalEvents,
    attention,
    attentionEligible,
    warn,
    google: options.google,
    push: { store: pushStore, vapid: config, fakeMode: config.BACKEND_MODE === "fake", sender: pushSender, fakeSender },
    companion: { backend, store: companionStore, workspace: config.WORKSPACE_DIR },
    pets: { store: petsStore, maxSheetBytes: config.PETS_MAX_SHEET_BYTES, backend },
    memoryStore: options.memoryStore,
    artifactStore: options.artifactStore,
    chatFilesStore: options.chatFilesStore,
    pushStore,
    shareStore: options.shareStore,
    companionStore,
    petsStore,
    dataDeleteThrottle,
    sessionOwners,
    // The bootstrap/admin account keeps the legacy store directories (#187);
    // every other account gets its own. Basic mode has no store and keeps the
    // single legacy principal.
    ownerPrincipal: attentionOwner,
    // A disabled account loses the streams and devices it registered while
    // enabled; its epoch already rejects new cookies (#187).
    revokePrincipal: createPrincipalRevoker(principalEvents, pushStore),
  })

  // Boot warm-up (#99): enabled accounts keep events observed after a restart.
  for (const principal of options.warmPrincipals ?? []) principalEvents.ensure(principal)

  return Object.assign(app, {
    sessionOwners,
    stop: () => {
      // Every hub owns an observer and maybe a notifier with host
      // subscriptions and reconnect timers; stopping the app must end them.
      principalEvents.stop()
      // The Hans adapter owns a background global-events loop outside the
      // port; shutting the app down must dispose it too (instanceof keeps
      // this composition-root choice out of the ChatBackend port).
      if (backend instanceof HansBackend) backend.dispose()
    },
  })
}
