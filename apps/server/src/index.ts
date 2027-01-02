import { randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { join } from "node:path"
import { FakeBackend, FakeHostSwitch, HansBackend, runWithHansUser } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import { usesAccountIdentities } from "./account-auth"
import { sharesOneHansIdentity } from "./principal-isolation"
import {
  ACCOUNT_RECONCILE_BOOT_DELAY_MS,
  ACCOUNT_RECONCILE_INTERVAL_MS,
  createAccountReconcile,
  hansSyncUser,
  type ReconcileAccounts,
} from "./account-reconcile"
import { ACCOUNT_DIR_NAME, createAccountStore } from "./account-store"
import type { AccountStore, AccountUser } from "./account-store"
import { importLegacyAccountStore } from "./account-store-import"
import { bindAdminExternalId, bootstrapAdminAccount, requireUsableHeaderIdentity } from "./account-bootstrap"
import { createApp } from "./app"
import { reportChatFileOrphans } from "./chat-files-audit"
import { COMPANION_DIR_NAME, createCompanionStore } from "./companion-store"
import { loadEnv } from "./env"
import { authSettings } from "./middleware"
import { createNodeRequestHandler } from "./node-adapter"
import { attachBrowserUpgrade } from "./browser-upgrade"
import { PETS_DIR_NAME, createPetsStore } from "./pets-store"
import {
  migratePrincipalOnce,
  mergedPrincipalFor,
  readPrincipalMarker,
  upgradePrincipalMarker,
} from "./principal-migration"
import { PUSH_DIR_NAME, createPushStore } from "./push-store"
import { createShareStore } from "./share-store"
import { readOwnedSessionInventory, SessionOwners } from "./session-owners"
import { resolveOwnerPrincipal } from "./owner-stores"
import { FixedWindowThrottle } from "./throttle"

const config = loadEnv()
const chatsDir = join(config.WORKSPACE_DIR, "chats")
// The account store lives on a BFF-only volume, never in the agent-shared
// chats tree (#94). The old location is imported once below.
const accountDir = config.ACCOUNT_STORE_DIR
const legacyAccountDir = join(chatsDir, ACCOUNT_DIR_NAME)

// The account store is on its own BFF-only volume. Creating the first
// super-admin is a boot action (like the chat-file audit below), not a
// `createApp` side effect: tests and embedded uses of the app must never write
// to a deployment's account store. A corrupt store throws here and stops the
// boot instead of being re-bootstrapped.
//
// Basic mode skips both: it authenticates from the environment only, and the
// documented rollback must not be blocked by a corrupt store or a bad admin
// email. Session and header modes never start without the store — header mode
// maps the gate identity onto one of these accounts.
let accountStore: AccountStore | undefined
let firstAdmin: AccountUser | undefined
if (usesAccountIdentities(config.AUTH_MODE)) {
  // One-time move off the agent-shared chats tree; a conflict stops the boot.
  // OPENCHAT_ACCOUNTS_IMPORT=off skips it and boots with the fresh store.
  importLegacyAccountStore({
    targetDir: accountDir,
    legacyDir: legacyAccountDir,
    enabled: config.OPENCHAT_ACCOUNTS_IMPORT,
    log: (message) => console.log(`[openchat] ${message}`),
    warn: (message) => console.warn(`[openchat] ${message}`),
  })
  // A marker written before it recorded its source is attributed to the legacy
  // principal, so the merge stays one-time and the notifier keeps its family.
  upgradePrincipalMarker(accountDir, config.OPENCHAT_USER)
  accountStore = createAccountStore({ dir: accountDir })
  const bootstrapped = await bootstrapAdminAccount(accountStore, {
    email: config.OPENCHAT_ADMIN_EMAIL,
    // Header mode has no login credential; the store still needs a digest, so
    // an unknown random value is used. It is never logged or accepted by a
    // route (login is disabled in that mode).
    password:
      config.OPENCHAT_PASSWORD ||
      (config.AUTH_MODE === "header" ? randomBytes(32).toString("base64url") : ""),
    passwordHash: config.OPENCHAT_PASSWORD_HASH,
    externalId: config.OPENCHAT_ADMIN_EXTERNAL_ID,
  })
  // A later boot on an existing store: bind the owner's gate identity once.
  // Header mode only; session/basic never read the header. An ambiguous or
  // conflicting value stops the boot instead of locking the owner out.
  if (config.AUTH_MODE === "header") {
    bindAdminExternalId(accountStore, {
      externalId: config.OPENCHAT_ADMIN_EXTERNAL_ID,
      adminEmail: config.OPENCHAT_ADMIN_EMAIL,
      log: (message) => console.log(`[openchat] ${message}`),
    })
    requireUsableHeaderIdentity(accountStore, config.OPENCHAT_ADMIN_EXTERNAL_ID)
  }
  /** The first admin: the bootstrap result, else the first stored super-admin. */
  firstAdmin =
    bootstrapped ??
    accountStore.users().find((user) => user.role === "super-admin") ??
    accountStore.users()[0]
}

// The stores that key records by principal are created here so the legacy
// `OPENCHAT_USER` rows can be merged into the admin id once, before the app
// serves. The legacy rows stay in place: a rollback or Basic-mode boot still
// reads them. The marker beside the account store makes it one-time, so a
// later delete under the account id is not undone by the next boot.
const pushStore = createPushStore({ dir: join(chatsDir, PUSH_DIR_NAME) })
// Share links are BFF-owned: the store lives on the BFF-only account volume,
// never in the agent-writable chats tree (#189).
const shareStore = createShareStore({ dir: join(accountDir, "shares") })
const companionStore = createCompanionStore({ dir: join(chatsDir, COMPANION_DIR_NAME) })
const petsStore = createPetsStore({
  dir: join(chatsDir, PETS_DIR_NAME),
  maxPerUser: config.PETS_MAX_PER_USER,
  maxSheetBytes: config.PETS_MAX_SHEET_BYTES,
  maxBytesPerUser: config.PETS_MAX_BYTES_PER_USER,
})
if (firstAdmin) {
  const merged = migratePrincipalOnce(
    config.OPENCHAT_USER,
    firstAdmin.id,
    { push: pushStore, companions: companionStore, pets: petsStore },
    { markerDir: accountDir, warn: (message) => console.warn(`[openchat] ${message}`) },
  )
  if (merged) {
    console.log(
      `[openchat] merged the legacy principal: push=${merged.push} ` +
        `companions=${merged.companions} pets=${merged.pets}`,
    )
  }
}
// Read-only (also in Basic mode, without loading the store): the marker tells
// the notifier which account owns the legacy rows and delete-all whether the
// caller may clear them. In session mode the target must be a live account.
const marker = readPrincipalMarker(accountDir)
const principalMerge = mergedPrincipalFor(marker, config.OPENCHAT_USER, (id) => {
  if (!accountStore) return true
  const account = accountStore.findById(id)
  return account !== undefined && !account.disabledAt
})

const backend: ChatBackend =
  config.BACKEND_MODE === "hans"
    ? new HansBackend({
        baseUrl: config.HANS_URL,
        username: config.HANS_USERNAME,
        password: config.HANS_PASSWORD,
        ssoHeader: config.HANS_SSO_HEADER || undefined,
        workspace: config.WORKSPACE_DIR,
        model: config.HANS_MODEL || undefined,
      })
    : new FakeHostSwitch(
        new FakeBackend({
          scenario: config.FAKE_SCENARIO,
          workspace: config.WORKSPACE_DIR,
          appsAvailable: config.FAKE_APPS,
          // The sidebar always has one nested pair. The document-part chat is
          // E2E-only: that stack seeds its bytes and lineage before boot, so
          // a plain dev or screenshot server never shows an unloadable part.
          seedSubagents: true,
          seedDocumentParts: config.FAKE_SEED_DOCUMENT_PARTS,
          seedModels: config.FAKE_MODELS,
        }),
      )

// Hans 0.14's explicit user-admin API is the live source of the 1:1
// OpenChat-account mapping. Reconcile before serving requests: SSO has no
// auto-create fallback, and a missing Hans principal must never share a
// service identity or appear healthy to the browser. The dedicated sync user
// (HANS_SYNC_USER) runs these admin calls; it is seeded into hans.json when SSO
// is configured and is never one of the managed u_... principals.
if (
  config.BACKEND_MODE === "hans" &&
  usesAccountIdentities(config.AUTH_MODE) &&
  config.HANS_SSO_HEADER &&
  accountStore &&
  backend.provisionAccount
) {
  try {
    for (const account of accountStore.users()) {
      await backend.provisionAccount(
        {
          id: account.id,
          role: account.role,
          disabled: Boolean(account.disabledAt),
        },
        config.HANS_SYNC_USER,
      )
    }
  } catch {
    console.error("[openchat] Hans account reconciliation failed; refusing to start")
    throw new Error("Hans account reconciliation failed")
  }
}

// One settings/throttle pair for both the app (middleware + login route) and
// the node adapter's pre-buffering gate: a second throttle would split the
// basic-mode failure budget across two buckets.
const settings = authSettings(config)
const loginThrottle = new FixedWindowThrottle()
const accountThrottle = new FixedWindowThrottle()
// Shared by the app (authoritative session reads refresh it) and the boot
// audit below.
const sessionOwners = new SessionOwners()
// Active principals warm their event hubs at boot (#99): automation events,
// push and detached turns stay observed after a restart. Disabled accounts
// are skipped; request authentication still warms others lazily.
const warmPrincipals = usesAccountIdentities(config.AUTH_MODE)
  ? (accountStore?.users().filter((user) => !user.disabledAt).map((user) => user.id) ?? [])
  : [config.OPENCHAT_USER]
// Without the forwarded header every request is the Hans service user, so all
// per-principal hubs would replay the same stream. One account can still use
// that shared identity; a second one cannot be told apart, so boot refuses it
// instead of warning and continuing (#187, Astra review).
if (
  sharesOneHansIdentity({
    backendMode: config.BACKEND_MODE,
    mode: config.AUTH_MODE,
    ssoHeader: config.HANS_SSO_HEADER,
    enabledAccounts: warmPrincipals.length,
  })
) {
  throw new Error(
    "[openchat] multiple accounts without HANS_SSO_HEADER share one Hans identity; enable SSO or keep one enabled account",
  )
}
// The runtime mirror (#205) runs as the sync user on an hourly timer and right
// after an account change; it is absent without the forwarded header, where
// the sync user is not a Hans admin.
const syncUser = hansSyncUser(config, backend)
const reconcileAccounts: ReconcileAccounts | undefined =
  syncUser && accountStore
    ? createAccountReconcile({ accounts: accountStore, backend, syncUser })
    : undefined
const app = createApp({
  config,
  backend,
  authSettings: settings,
  accountStore,
  principalMerge,
  ...(config.BACKEND_MODE === "hans" &&
    usesAccountIdentities(config.AUTH_MODE) &&
    config.HANS_SSO_HEADER &&
    backend.provisionAccount
    ? {
        provisionAccount: (account: import("./auth").SessionAccount, actorId: string) =>
          backend.provisionAccount!(
            {
              id: account.id,
              role: account.role,
              disabled: Boolean(account.disabledAt),
            },
            actorId,
          ),
      }
    : {}),
  ...(reconcileAccounts ? { reconcileAccounts } : {}),
  loginThrottle,
  accountThrottle,
  pushStore,
  shareStore,
  companionStore,
  petsStore,
  sessionOwners,
  warmPrincipals,
})

const handleRequest = createNodeRequestHandler({
  config,
  settings,
  accounts: accountStore,
  loginThrottle,
  fetch: async (request, env) => app.fetch(request, env),
})

// Read-only boot audit: names chat directories without a session and files
// without metadata. It never deletes, and a host that cannot list sessions
// (offline at boot) must not block the listen. Hans scopes session reads to
// the authenticated reader, so every principal is listed in its identity
// context; only owned inventory populates the registry. The audit runs over
// the union (per-principal reports would call every other user's live chat an
// orphan). A failed listing skips the report rather than misreport.
const bootPrincipals = usesAccountIdentities(config.AUTH_MODE)
  ? (accountStore?.users().map((user) => user.id) ?? [])
  : [config.OPENCHAT_USER]
void Promise.allSettled(
  bootPrincipals.map(async (principal) => {
    const sessions = await runWithHansUser(principal, () => backend.listSessions())
    const owned = await runWithHansUser(principal, () =>
      readOwnedSessionInventory(config, backend, principal, resolveOwnerPrincipal(accountStore, config.OPENCHAT_USER)))
    for (const session of sessions) {
      // Only an authoritative inventory fills gaps; shared reads do not.
      if (owned?.has(session.id) && sessionOwners.owner(session.id) === undefined) {
        sessionOwners.record(session.id, principal)
      }
    }
    return sessions.map((session) => session.id)
  }),
)
  .then((results) => {
    if (bootPrincipals.length === 0) return
    if (results.some((result) => result.status === "rejected")) {
      // One unreadable principal disables the union report; say so instead of
      // silently skipping the audit for everyone.
      console.warn("[openchat] boot session listing failed; chat-file orphan report skipped")
      return
    }
    const sessionIDs = results.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    )
    return reportChatFileOrphans({ workspaceDir: config.WORKSPACE_DIR, sessionIDs })
  })
  .catch(() => undefined)

const server = createServer((request, response) => {
  handleRequest(request, response).catch(() => {
    if (!response.headersSent) {
      response.statusCode = 500
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ error: { code: "internal_error", message: "Unexpected server error" } }))
      return
    }
    response.end()
  })
})

// The browser live stream is a WebSocket: it upgrades before Hono sees it, so
// it authenticates and resolves its Hans identity on the raw request itself.
attachBrowserUpgrade(server, {
  config,
  settings,
  accounts: accountStore,
  loginThrottle,
  backend,
  canAccessSession: async (user, sessionID) => {
    const owner = sessionOwners.owner(sessionID)
    if (owner !== undefined) return owner === user
    try {
      const found = (await backend.listSessions()).some((session) => session.id === sessionID)
      if (found) sessionOwners.record(sessionID, user)
      return found
    } catch {
      return false
    }
  },
})

// The runtime account mirror: one sweep shortly after boot (the boot loop
// above already mapped the store; this one also sweeps orphans) and then
// hourly. Both timers are unref'd so they never keep the process alive, and
// shutdown clears them like the principal hubs.
let reconcileBootTimer: ReturnType<typeof setTimeout> | undefined
let reconcileTimer: ReturnType<typeof setInterval> | undefined
if (reconcileAccounts) {
  const runReconcile = reconcileAccounts
  reconcileBootTimer = setTimeout(() => void runReconcile(), ACCOUNT_RECONCILE_BOOT_DELAY_MS)
  reconcileTimer = setInterval(() => void runReconcile(), ACCOUNT_RECONCILE_INTERVAL_MS)
  reconcileBootTimer.unref()
  reconcileTimer.unref()
}

// The principal hubs own host subscriptions and reconnect timers; a discarded
// app instance must stop them, not just close the listener.
let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  if (reconcileBootTimer !== undefined) clearTimeout(reconcileBootTimer)
  if (reconcileTimer !== undefined) clearInterval(reconcileTimer)
  app.stop()
  server.close(() => process.exit(0))
}
process.once("SIGTERM", shutdown)
process.once("SIGINT", shutdown)

server.listen(config.PORT, config.HOST, () => {
  console.log(
    `[openchat] server listening on http://${config.HOST}:${config.PORT} (mode=${config.BACKEND_MODE})`,
  )
})
