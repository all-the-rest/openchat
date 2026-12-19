import type { Hono } from "hono"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hashSync } from "bcryptjs"
import { afterEach } from "vitest"
import type {
  BackgroundJob,
  EventEnvelope,
  FakeScenario,
  SearchSource,
  SessionInfo,
  TurnPolicy,
} from "@openchat/contracts"
import { FakeBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import type { AppEnv } from "../src/app"
import { createAccountStore } from "../src/account-store"
import type { AccountStore } from "../src/account-store"
import type { CredentialVerifier } from "../src/auth"
import type { ArtifactStore } from "../src/artifacts-store"
import type { ChatFilesStore } from "../src/chat-files-store"
import type { ArtifactStatFsFn } from "../src/artifacts-internal"
import type { CodeProbe } from "../src/code"
import type { CompanionStore } from "../src/companion-store"
import type { PetsStore } from "../src/pets-store"
import type { PushStore } from "../src/push-store"
import type { AppsCache, AppsProbe } from "../src/apps-cache"
import { loadEnv } from "../src/env"
import type { EnvConfig } from "../src/env"
import { createMemoryStore } from "../src/memory-store"
import type { FixedWindowThrottle, VerificationGate } from "../src/throttle"

/**
 * bcrypt cost 4 digest of `secret-password` (the same vector `auth.test.ts`
 * pins). Tests use a low cost so a login stays fast; production bootstraps at
 * cost 12.
 */
export const TEST_PASSWORD_HASH =
  "$2a$04$Yq4Me9RVGpnS4XyTf0tQPuN/p6CYrC22mxsDjzEp9Tpg3m6Qrlbpq"

/** Test admin identity derived from the default `OPENCHAT_USER=owner`. */
export const TEST_ADMIN_EMAIL = "owner@localhost"

const cheapHashes = new Map<string, string>()

/** Throwaway account directories made by this module, removed after each test. */
const accountDirs: string[] = []
afterEach(() => {
  for (const dir of accountDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Cost-4 digest for a plaintext test password, cached per value. */
function cheapHash(password: string): string {
  const cached = cheapHashes.get(password)
  if (cached) return cached
  const digest = hashSync(password, 4)
  cheapHashes.set(password, digest)
  return digest
}

/**
 * A throwaway account store with one super-admin, for tests that build the app
 * themselves. Defaults to the identity `makeServer` would bootstrap.
 */
export function testAccountStore(
  options: { email?: string; passwordHash?: string } = {},
): AccountStore {
  const dir = mkdtempSync(join(tmpdir(), "openchat-test-accounts-"))
  accountDirs.push(dir)
  const store = createAccountStore({ dir })
  store.createUser({
    email: options.email ?? TEST_ADMIN_EMAIL,
    passwordHash: options.passwordHash ?? TEST_PASSWORD_HASH,
    role: "super-admin",
  })
  return store
}

export interface TestServer {
  app: ReturnType<typeof createApp>
  backend: FakeBackend
  config: EnvConfig
  accounts: AccountStore
  /** The bootstrap admin's id: the session principal the routes see. */
  principal: string
}

/**
 * What a helper actually needs from a server. Tests that build the app
 * themselves pass a literal `{ app, backend, config }`, so only `app` is
 * mandatory here; `login` additionally requires `config` for its default
 * identity, expressed at that call site.
 */
export interface AppUnderTest {
  app: Hono<AppEnv>
  backend?: unknown
  config?: EnvConfig
}

export interface TestServerOptions {
  scenario?: FakeScenario
  delayMs?: number
  env?: Record<string, string | undefined>
  sttTimeoutMs?: number
  sseHeartbeatMs?: number
  /** Sources the fake reports as unavailable. */
  disabledSources?: readonly SearchSource[]
  /** Sources whose fake query throws. */
  failingSources?: readonly SearchSource[]
  /** Overrides `FAKE_APPS`; false simulates a host without an app surface. */
  appsAvailable?: boolean
  /** Records connect/disconnect calls. */
  onAppAction?: (action: "connect" | "disconnect", name: string) => void
  /** Deterministic background jobs for `/api/jobs`. */
  seedJobs?: readonly BackgroundJob[]
  /** Seeds the parent/child subagent pair in the fake backend. */
  seedSubagents?: boolean
  /** Seeds one chat with a read-only document part (#96 slice 2). */
  seedDocumentParts?: boolean
  /** Code host health probe; keeps tests off the network. */
  codeProbe?: CodeProbe
  codeStatusCacheMs?: number
  codeNow?: () => number
  codeTicketThrottle?: FixedWindowThrottle
  /** App surface probe; the default reads the fake backend. */
  appsProbe?: AppsProbe
  appsCache?: AppsCache
  appsCacheMs?: number
  appsNow?: () => number
  appsActionThrottle?: FixedWindowThrottle
  /** Provider connect throttle; tests inject a clock-bound instance. */
  providerConnectThrottle?: FixedWindowThrottle
  /** Injected clock for the fake backend, e.g. OAuth attempt expiry. */
  now?: () => number
  /** Delay before a fake OAuth attempt completes. */
  oauthDelayMs?: number
  /** False starts the fake without a model (first-run onboarding). */
  seedModels?: boolean
  /** Artifact creation throttle; tests inject a clock-bound instance. */
  artifactsThrottle?: FixedWindowThrottle
  artifactsNow?: () => number
  /** Worktree creation throttle; tests inject a clock-bound instance. */
  worktreeThrottle?: FixedWindowThrottle
  /** Filesystem probe for the artifact capacity guard; tests simulate a full disk. */
  artifactsStatfs?: ArtifactStatFsFn
  /** Capacity threshold for the artifact capacity guard. */
  artifactsFullThreshold?: number
  /** Credential verifier; tests inject one they can hold open. */
  verify?: CredentialVerifier
  provisionAccount?: import("../src/auth-routes").ProvisionAccount
  /** Login concurrency gate; tests shrink it to one permit. */
  verificationGate?: VerificationGate
  /** Account store; defaults to a throwaway store holding the config admin. */
  accountStore?: AccountStore
  /** Per-account login throttle; tests inject a clock-bound instance. */
  accountThrottle?: FixedWindowThrottle
  /** Bounded compaction wait before a prompt; tests shorten it. */
  compactionWaitMs?: number
  /** Tokens each fake assistant turn reports. */
  usageTokens?: number
  /** Resolved chat policy; injected so a test can change the soft cap alone. */
  chatPolicy?: TurnPolicy
  /** Companion store; shared by two app instances for owner-scoping tests. */
  companionStore?: CompanionStore
  /** Pet store; shared by two app instances for owner-scoping tests. */
  petsStore?: PetsStore
  /** Delete-all stores; shared by two apps for owner-scoping tests. */
  pushStore?: PushStore
  memoryStore?: ReturnType<typeof createMemoryStore>
  artifactStore?: ArtifactStore
  chatFilesStore?: ChatFilesStore
  /** Delete-all throttle; injected by tests that check refusal paths. */
  dataDeleteThrottle?: FixedWindowThrottle
  /** Wires the session-mode principal merge for legacy-key tests. */
  principalMerge?: boolean
  /** Boot/audit warning sink; captured by deletion tests. */
  warn?: (message: string) => void
}

export function makeConfig(overrides: Record<string, string | undefined> = {}): EnvConfig {
  return loadEnv({
    source: {
      AUTH_MODE: "session",
      OPENCHAT_USER: "owner",
      OPENCHAT_PASSWORD: "secret-password",
      SESSION_SECRET: "test-secret-test-secret-test-secret",
      SESSION_TTL_SECONDS: "3600",
      WORKSPACE_DIR: "/workspace",
      BACKEND_MODE: "fake",
      FAKE_SCENARIO: "default",
      ...overrides,
    },
    warn: () => {},
  })
}

export function makeServer(options: TestServerOptions = {}): TestServer {
  const config = makeConfig(options.env)
  const backend = new FakeBackend({
    scenario: options.scenario ?? config.FAKE_SCENARIO,
    delayMs: options.delayMs ?? 0,
    workspace: config.WORKSPACE_DIR,
    disabledSources: options.disabledSources,
    failingSources: options.failingSources,
    appsAvailable: options.appsAvailable ?? config.FAKE_APPS,
    onAppAction: options.onAppAction,
    seedJobs: options.seedJobs,
    seedSubagents: options.seedSubagents,
    seedDocumentParts: options.seedDocumentParts,
    usageTokens: options.usageTokens,
    now: options.now,
    oauthDelayMs: options.oauthDelayMs,
    seedModels: options.seedModels,
  })
  const accountStore =
    options.accountStore ??
    testAccountStore({
      email: config.OPENCHAT_ADMIN_EMAIL,
      passwordHash: config.OPENCHAT_PASSWORD_HASH || cheapHash(config.OPENCHAT_PASSWORD),
    })
  return {
    app: createApp({
      config,
      backend,
      accountStore,
      principalMerge: options.principalMerge
        ? { target: accountStore.users()[0]?.id ?? "", legacy: [config.OPENCHAT_USER] }
        : undefined,
      accountThrottle: options.accountThrottle,
      sttTimeoutMs: options.sttTimeoutMs,
      sseHeartbeatMs: options.sseHeartbeatMs,
      codeProbe: options.codeProbe,
      codeStatusCacheMs: options.codeStatusCacheMs,
      codeNow: options.codeNow,
      codeTicketThrottle: options.codeTicketThrottle,
      appsProbe: options.appsProbe,
      appsCache: options.appsCache,
      appsCacheMs: options.appsCacheMs,
      appsNow: options.appsNow,
      appsActionThrottle: options.appsActionThrottle,
      providerConnectThrottle: options.providerConnectThrottle,
      artifactsThrottle: options.artifactsThrottle,
      artifactsNow: options.artifactsNow,
      worktreeThrottle: options.worktreeThrottle,
      // A roomy disk by default: the host's free space must not decide a
      // test. The capacity guard's tests inject their own probe.
      artifactsStatfs:
        options.artifactsStatfs ?? (async () => ({ blocks: 1000, bavail: 900 })),
      artifactsFullThreshold: options.artifactsFullThreshold,
      verify: options.verify,
      provisionAccount: options.provisionAccount,
      verificationGate: options.verificationGate,
      compactionWaitMs: options.compactionWaitMs,
      chatPolicy: options.chatPolicy,
      companionStore: options.companionStore,
      petsStore: options.petsStore,
      pushStore: options.pushStore,
      memoryStore: options.memoryStore,
      artifactStore: options.artifactStore,
      chatFilesStore: options.chatFilesStore,
      dataDeleteThrottle: options.dataDeleteThrottle,
      warn: options.warn,
    }),
    backend,
    config,
    accounts: accountStore,
    principal: accountStore.users()[0]?.id ?? "",
  }
}

export async function login(
  server: AppUnderTest & { config: EnvConfig },
  password = "secret-password",
  user = server.config.OPENCHAT_ADMIN_EMAIL,
): Promise<string> {
  const response = await server.app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user, password }),
  })
  if (response.status !== 200) throw new Error(`Login failed with ${response.status}`)
  const header = response.headers.get("set-cookie") ?? ""
  const cookie = header.split(";")[0]
  if (!cookie) throw new Error("Login returned no cookie")
  return cookie
}

export function basicHeader(user = "owner", password = "secret-password"): string {
  return `Basic ${btoa(`${user}:${password}`)}`
}

/**
 * Creates one chat through the real route. Chat-file routes prove session
 * ownership (#94), so a test that touches them needs an existing session.
 */
export async function createSession(
  server: { app: AppUnderTest["app"] },
  cookie: string,
  title = "Chat",
): Promise<SessionInfo> {
  const response = await server.app.request("/api/sessions", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ title }),
  })
  if (response.status !== 200) throw new Error(`Create session failed with ${response.status}`)
  return (await response.json()) as SessionInfo
}

export interface SseClient {
  events: EventEnvelope[]
  /** Raw response text, including comment and retry frames. */
  rawText(): string
  /** Waits until an event matching the predicate has arrived. */
  waitFor(predicate: (event: EventEnvelope) => boolean): Promise<EventEnvelope>
  waitForCount(type: string, count: number): Promise<void>
  close(): Promise<void>
}

/**
 * Opens `/api/events` and collects parsed envelopes in the background. The
 * response body stays open until `close()` aborts it.
 */
export async function openEvents(
  server: AppUnderTest,
  cookie: string,
): Promise<SseClient> {
  const abort = new AbortController()
  const response = await server.app.request("/api/events", {
    headers: { cookie },
    signal: abort.signal,
  })
  if (response.status !== 200) throw new Error(`SSE failed with ${response.status}`)
  const body = response.body
  if (!body) throw new Error("SSE response has no body")

  const reader = body.getReader()
  const decoder = new TextDecoder()
  const events: EventEnvelope[] = []
  let raw = ""
  let buffer = ""
  let closed = false

  const pump = (async () => {
    try {
      while (!closed) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value, { stream: true })
        raw += chunk
        buffer += chunk
        let separator = buffer.indexOf("\n\n")
        while (separator >= 0) {
          const frame = buffer.slice(0, separator)
          buffer = buffer.slice(separator + 2)
          for (const line of frame.split("\n")) {
            if (line.startsWith("data: ")) {
              events.push(JSON.parse(line.slice("data: ".length)) as EventEnvelope)
            }
          }
          separator = buffer.indexOf("\n\n")
        }
      }
    } catch {
      // Aborting the request tears the stream down.
    }
  })()

  const waitFor = async (
    predicate: (event: EventEnvelope) => boolean,
  ): Promise<EventEnvelope> => {
    const deadline = Date.now() + 2000
    while (Date.now() <= deadline) {
      const found = events.find(predicate)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(
      `Timed out waiting for an SSE event; received: ${events.map((event) => event.type).join(", ")}`,
    )
  }

  const waitForCount = async (type: string, count: number): Promise<void> => {
    await waitFor(() => events.filter((event) => event.type === type).length >= count)
  }

  const close = async (): Promise<void> => {
    closed = true
    abort.abort()
    await reader.cancel().catch(() => {})
    await pump.catch(() => {})
  }

  return { events, rawText: () => raw, waitFor, waitForCount, close }
}

export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T
}
