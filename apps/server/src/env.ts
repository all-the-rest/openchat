import { randomBytes } from "node:crypto"
import { join } from "node:path"
import type { FakeScenario } from "@openchat/contracts"
import { isFakeScenario } from "@openchat/opencode"
import { ARTIFACT_DIR_NAME, loadArtifactEnv } from "./env-artifacts"
import { loadAccountEnv, type AccountEnv } from "./env-accounts"
import { loadDocumentsEnv } from "./env-documents"
import { loadMemoryEnv } from "./env-memory"
import { loadPetsEnv, type PetsEnv } from "./env-pets"
import { loadWorkspaceEnv, type WorkspaceFileEnv } from "./env-workspace"
import { loadCredentialEnv } from "./env-auth"
import { loadHansEnv, type HansEnv } from "./env-hans"
import { loadVapidEnv } from "./env-vapid"
import { readCodeHostOrigin, readOpencodeUrl } from "./env-urls"
import { readFallbackPaidTurns } from "./env-fallback"
import { read, readBoolean, readNumber, readPort, readSecret, readTokenCap } from "./env-parse"
import { sttModelDir } from "./models"
import { webDistDir } from "./static"

export type BackendMode = "fake" | "live" | "hans"
export type AuthMode = "session" | "basic"

export interface EnvConfig extends WorkspaceFileEnv, HansEnv, PetsEnv, AccountEnv {
  HOST: string
  PORT: number
  WORKSPACE_DIR: string
  BACKEND_MODE: BackendMode
  FAKE_SCENARIO: FakeScenario
  /**
   * Fake mode only: `false` hides the app surface so the UI's "capability
   * absent" state is reachable in a browser. A live host decides for itself.
   */
  FAKE_APPS: boolean
  /**
   * Fake mode only: `false` starts with no model, so the first-run onboarding
   * is reachable in a browser without a real provider.
   */
  FAKE_MODELS: boolean
  /**
   * Fake mode only: `on` seeds the document-part demo chat. The E2E stack also
   * seeds its bytes and lineage on disk; off by default so a dev or screenshot
   * fake server never shows a part whose source cannot load.
   */
  FAKE_SEED_DOCUMENT_PARTS: boolean
  OPENCODE_URL: string
  /** Built SPA directory served by the BFF; empty in development. */
  WEB_DIST_DIR: string
  OPENCODE_USERNAME: string
  OPENCODE_PASSWORD: string
  /** Plaintext login credential; empty when `OPENCHAT_PASSWORD_HASH` is set. */
  OPENCHAT_PASSWORD: string
  /** bcrypt login hash; empty when `OPENCHAT_PASSWORD` is set. */
  OPENCHAT_PASSWORD_HASH: string
  OPENCHAT_USER: string
  AUTH_MODE: AuthMode
  SESSION_SECRET: string
  SESSION_TTL_SECONDS: number
  COOKIE_SECURE: boolean
  TRUST_PROXY: boolean
  /** Empty when no Whisper-compatible service is configured (dictation off). */
  STT_URL: string
  /** Sent upstream as a bearer token; empty when unset. Never logged. */
  STT_API_KEY: string
  /** Directory holding the pinned local model files served under `/models/`. */
  STT_MODEL_DIR: string
  DICTATION_MAX_SECONDS: number
  DICTATION_MAX_BYTES: number
  /** Empty when the deployment has no Code host (surface off). */
  CODE_HOST_ORIGIN: string
  /** Shared with the Code host; empty when the surface is not configured. */
  CODE_TICKET_SECRET: string
  CODE_TICKET_TTL_SECONDS: number
  CODE_STATUS_TIMEOUT_MS: number
  /** Public base URL of the artifact host; empty when artifacts are off. */
  ARTIFACT_HOST_URL: string
  /** Shared HMAC key for signed artifact URLs; empty when artifacts are off. */
  ARTIFACT_SIGNING_KEY: string
  /** Directory holding one subdirectory per artifact. */
  ARTIFACTS_DIR: string
  /**
   * Bearer token for `POST /internal/artifacts`, shared with the MCP tool.
   * Generated for a development boot; required in production once the surface
   * is configured.
   */
  ARTIFACT_INTERNAL_TOKEN: string
  /** Absolute memory store directory and the `POST /internal/memory` token. */
  MEMORY_DATA_DIR: string
  MEMORY_INTERNAL_TOKEN: string
  /** Hard cap for `facts.jsonl` in bytes; a write that would cross it is refused. */
  MEMORY_MAX_FACTS_BYTES: number
  /**
   * Documents surface (issue #107): the BFF alone holds the service token and
   * calls `DOCUMENTS_URL`; `DOCUMENTS_INTERNAL_TOKEN` authorizes the MCP
   * sidecar's `POST /internal/documents`. Empty tokens in development disable
   * the surface (503); production refuses to boot without both.
   */
  DOCUMENTS_URL: string
  DOCUMENTS_TOKEN: string
  DOCUMENTS_INTERNAL_TOKEN: string
  /** Accepted prompts allowed per address inside one 60 s window. */
  PROMPT_THROTTLE_LIMIT: number
  /** `0` disables the BFF-side guard and leaves compaction to the host policy. */
  CHAT_CONTEXT_SOFT_CAP: number
  /** JSON array of `ModelRef`; empty means no fallback chain. Validated at startup. */
  FALLBACK_CHAIN_JSON: string
  /** Paid turns allowed per local day as a turn count; 0 disables the cap. */
  FALLBACK_PAID_DAILY_TURNS: number
  /** Directory for the per-day usage ledger. */
  FALLBACK_USAGE_DIR: string
  /** VAPID trio; all three or none. Never logged. */
  VAPID_PUBLIC_KEY: string
  VAPID_PRIVATE_KEY: string
  VAPID_SUBJECT: string
}

export interface LoadEnvOptions {
  /** Defaults to `console.warn`; tests pass a no-op. */
  warn?: (message: string) => void
  /** Injected for tests; defaults to `process.env`. */
  source?: Record<string, string | undefined>
}

const DEFAULT_HOST = "127.0.0.1"
const DEFAULT_PORT = 8787
const DEFAULT_TTL_SECONDS = 604_800
const DEFAULT_DICTATION_MAX_SECONDS = 120
export const DEFAULT_PROMPT_THROTTLE_LIMIT = 30
const DEFAULT_DICTATION_MAX_BYTES = 26_214_400
/** Compact before the next prompt at 200k tokens unless the owner overrides it. */
const DEFAULT_CONTEXT_SOFT_CAP = 200_000
const DEFAULT_CODE_TICKET_TTL_SECONDS = 60
const DEFAULT_CODE_STATUS_TIMEOUT_MS = 2_000
/** Matches the Code host's probe bound: a status probe must not hold a socket. */
const MIN_CODE_STATUS_TIMEOUT_MS = 100
const MAX_CODE_STATUS_TIMEOUT_MS = 10_000
/** Matches `MAX_TICKET_TTL_SECONDS` in `@openchat/code-ticket`. */
const MAX_CODE_TICKET_TTL_SECONDS = 60
/** Upper bound for a single upload (route buffers audio in memory): 100 MiB. */
const DICTATION_MAX_BYTES_CEILING = 104_857_600

/** Reads/validates configuration; boot warnings never contain credentials. */
export function loadEnv(options: LoadEnvOptions = {}): EnvConfig {
  const source = options.source ?? process.env
  const warn = options.warn ?? ((message: string) => console.warn(`[openchat] ${message}`))

  const modeValue = read(source, "BACKEND_MODE")
  // Fail closed on a typo: an unknown mode must never silently boot the fake
  // backend (which production already refuses). The value is never echoed.
  if (modeValue !== undefined && modeValue !== "fake" && modeValue !== "live" && modeValue !== "hans") {
    throw new Error("BACKEND_MODE must be fake, live or hans")
  }
  const backendMode: BackendMode = modeValue === "live" ? "live" : modeValue === "hans" ? "hans" : "fake"
  const authMode: AuthMode = read(source, "AUTH_MODE") === "basic" ? "basic" : "session"
  const productionBoot = source.NODE_ENV === "production"

  if (backendMode === "fake" && productionBoot) {
    throw new Error("BACKEND_MODE=fake is not allowed with NODE_ENV=production")
  }
  if (backendMode === "live" && !readSecret(source, "OPENCODE_PASSWORD")) {
    if (productionBoot) {
      throw new Error(
        "OPENCODE_PASSWORD must be set when BACKEND_MODE=live and NODE_ENV=production",
      )
    }
    warn("BACKEND_MODE=live without OPENCODE_PASSWORD; OpenCode will answer 401")
  }
  const hans = loadHansEnv(source, { backendMode, authMode, warn, production: productionBoot })
  // A partial VAPID trio is a typo, never a mode. Messages name variables only;
  // neither key nor subject may reach a log.
  const vapid = loadVapidEnv(source)

  const scenarioValue = read(source, "FAKE_SCENARIO") ?? "default"
  if (!isFakeScenario(scenarioValue)) {
    warn(`FAKE_SCENARIO=${scenarioValue} is unknown; using default`)
  }

  // `off` makes the fake backend answer as a host without an app surface, so
  // the UI's hidden state is browsable. Only `BACKEND_MODE=fake` reads it.
  const fakeAppsValue = read(source, "FAKE_APPS")?.toLowerCase() ?? "on"
  if (fakeAppsValue !== "on" && fakeAppsValue !== "off") {
    warn("FAKE_APPS must be on or off; using on")
  }

  // `off` starts the fake without a model. Only `BACKEND_MODE=fake` reads it.
  const fakeModelsValue = read(source, "FAKE_MODELS")?.toLowerCase() ?? "on"
  if (fakeModelsValue !== "on" && fakeModelsValue !== "off") {
    warn("FAKE_MODELS must be on or off; using on")
  }

  // Only the E2E stack sets this on: it seeds the matching artifact bytes and
  // lineage before the BFF starts, so the chat's document part can load.
  const fakeSeedDocumentPartsValue =
    read(source, "FAKE_SEED_DOCUMENT_PARTS")?.toLowerCase() ?? "off"
  if (fakeSeedDocumentPartsValue !== "on" && fakeSeedDocumentPartsValue !== "off") {
    warn("FAKE_SEED_DOCUMENT_PARTS must be on or off; using off")
  }

  const credentials = loadCredentialEnv({
    password: readSecret(source, "OPENCHAT_PASSWORD"),
    passwordHash: readSecret(source, "OPENCHAT_PASSWORD_HASH"),
  })
  const workspaceDir = read(source, "WORKSPACE_DIR") ?? process.cwd()
  const accounts = loadAccountEnv(source, authMode, workspaceDir)
  let secret = read(source, "SESSION_SECRET")
  const cookieSecure = readBoolean(source, "COOKIE_SECURE")
  const allowInsecureCookie = readBoolean(source, "ALLOW_INSECURE_COOKIE")

  const codeHostOrigin = readCodeHostOrigin(source)
  let codeTicketSecret = readSecret(source, "CODE_TICKET_SECRET")
  let codeTicketTtl = readNumber(
    source,
    "CODE_TICKET_TTL_SECONDS",
    DEFAULT_CODE_TICKET_TTL_SECONDS,
    warn,
  )
  if (codeTicketTtl > MAX_CODE_TICKET_TTL_SECONDS) {
    if (productionBoot) {
      throw new Error(
        `CODE_TICKET_TTL_SECONDS must not exceed ${MAX_CODE_TICKET_TTL_SECONDS} seconds ` +
          "when NODE_ENV=production",
      )
    }
    warn(
      `CODE_TICKET_TTL_SECONDS is above the ${MAX_CODE_TICKET_TTL_SECONDS} s ceiling; ` +
        "using the ceiling",
    )
    codeTicketTtl = MAX_CODE_TICKET_TTL_SECONDS
  }
  if (codeHostOrigin) {
    if (productionBoot && new URL(codeHostOrigin).protocol !== "https:") {
      throw new Error("CODE_HOST_ORIGIN must use https when NODE_ENV=production")
    }
    if (!codeTicketSecret) {
      if (productionBoot) {
        throw new Error(
          "CODE_TICKET_SECRET must be set when CODE_HOST_ORIGIN is configured " +
            "and NODE_ENV=production",
        )
      }
      codeTicketSecret = randomBytes(32).toString("base64url")
      warn("CODE_TICKET_SECRET is unset; generated an ephemeral secret for this boot")
    }
  }

  // The artifact surface needs both halves; `loadArtifactEnv` validates them
  // together and warns when a deployment configured only one.
  const artifacts = loadArtifactEnv(
    {
      hostUrl: read(source, "ARTIFACT_HOST_URL"),
      signingKey: readSecret(source, "ARTIFACT_SIGNING_KEY"),
      internalToken: readSecret(source, "ARTIFACT_INTERNAL_TOKEN"),
    },
    { production: productionBoot, warn },
  )
  const memory = loadMemoryEnv(
    {
      dataDir: read(source, "MEMORY_DATA_DIR"),
      internalToken: readSecret(source, "MEMORY_INTERNAL_TOKEN"),
      maxFactsBytes: read(source, "MEMORY_MAX_FACTS_BYTES"),
    },
    { production: productionBoot, warn },
  )
  const documents = loadDocumentsEnv(
    {
      url: read(source, "DOCUMENTS_URL"),
      serviceToken: readSecret(source, "DOCUMENTS_TOKEN"),
      internalToken: readSecret(source, "DOCUMENTS_INTERNAL_TOKEN"),
    },
    { production: productionBoot },
  )
  const workspaceFiles = loadWorkspaceEnv(source, warn)
  const pets = loadPetsEnv(source, warn)

  if (authMode === "basic" && credentials.passwordHash) {
    throw new Error(
      "AUTH_MODE=basic requires OPENCHAT_PASSWORD; HTTP Basic cannot verify a bcrypt hash",
    )
  }

  if (productionBoot) {
    // Refusals name the variable only; a secret value must never reach a log.
    if (!secret) {
      throw new Error("SESSION_SECRET must be set when NODE_ENV=production")
    }
    if (authMode === "session" && !cookieSecure && !allowInsecureCookie) {
      throw new Error(
        "COOKIE_SECURE=1 is required when NODE_ENV=production with AUTH_MODE=session " +
          "(or set AUTH_MODE=basic or ALLOW_INSECURE_COOKIE=1)",
      )
    }
    if (authMode === "session" && !cookieSecure) {
      warn("ALLOW_INSECURE_COOKIE=1: the session cookie is sent without Secure")
    }
  }

  if (!secret) {
    secret = randomBytes(32).toString("base64url")
    warn("SESSION_SECRET is unset; generated an ephemeral secret for this boot")
  }

  let dictationMaxBytes = readNumber(
    source,
    "DICTATION_MAX_BYTES",
    DEFAULT_DICTATION_MAX_BYTES,
    warn,
  )
  if (dictationMaxBytes > DICTATION_MAX_BYTES_CEILING) {
    warn(`DICTATION_MAX_BYTES is above the 100 MiB ceiling; using the ceiling`)
    dictationMaxBytes = DICTATION_MAX_BYTES_CEILING
  }

  let codeStatusTimeoutMs = readNumber(
    source,
    "CODE_STATUS_TIMEOUT_MS",
    DEFAULT_CODE_STATUS_TIMEOUT_MS,
    warn,
  )
  if (codeStatusTimeoutMs < MIN_CODE_STATUS_TIMEOUT_MS) {
    warn(
      `CODE_STATUS_TIMEOUT_MS is below the ${MIN_CODE_STATUS_TIMEOUT_MS} ms floor; ` +
        "using the floor",
    )
    codeStatusTimeoutMs = MIN_CODE_STATUS_TIMEOUT_MS
  } else if (codeStatusTimeoutMs > MAX_CODE_STATUS_TIMEOUT_MS) {
    warn(
      `CODE_STATUS_TIMEOUT_MS is above the ${MAX_CODE_STATUS_TIMEOUT_MS} ms ceiling; ` +
        "using the ceiling",
    )
    codeStatusTimeoutMs = MAX_CODE_STATUS_TIMEOUT_MS
  }

  return {
    HOST: read(source, "HOST") ?? DEFAULT_HOST,
    PORT: readPort(source, DEFAULT_PORT, warn),
    WORKSPACE_DIR: workspaceDir,
    ...workspaceFiles,
    BACKEND_MODE: backendMode,
    ...hans,
    FAKE_SCENARIO: isFakeScenario(scenarioValue) ? scenarioValue : "default",
    FAKE_APPS: fakeAppsValue !== "off",
    FAKE_MODELS: fakeModelsValue !== "off",
    FAKE_SEED_DOCUMENT_PARTS: fakeSeedDocumentPartsValue === "on",
    OPENCODE_URL: readOpencodeUrl(source),
    WEB_DIST_DIR: webDistDir(source),
    OPENCODE_USERNAME: read(source, "OPENCODE_USERNAME") ?? "opencode",
    OPENCODE_PASSWORD: readSecret(source, "OPENCODE_PASSWORD") ?? "",
    OPENCHAT_PASSWORD: credentials.password,
    OPENCHAT_PASSWORD_HASH: credentials.passwordHash,
    OPENCHAT_USER: read(source, "OPENCHAT_USER") ?? "owner",
    AUTH_MODE: authMode,
    SESSION_SECRET: secret,
    SESSION_TTL_SECONDS: readNumber(source, "SESSION_TTL_SECONDS", DEFAULT_TTL_SECONDS, warn),
    COOKIE_SECURE: cookieSecure,
    TRUST_PROXY: readBoolean(source, "TRUST_PROXY"),
    STT_URL: read(source, "STT_URL") ?? "",
    STT_API_KEY: readSecret(source, "STT_API_KEY") ?? "",
    STT_MODEL_DIR: sttModelDir(source),
    DICTATION_MAX_SECONDS: readNumber(
      source,
      "DICTATION_MAX_SECONDS",
      DEFAULT_DICTATION_MAX_SECONDS,
      warn,
    ),
    DICTATION_MAX_BYTES: dictationMaxBytes,
    CODE_HOST_ORIGIN: codeHostOrigin,
    CODE_TICKET_SECRET: codeTicketSecret ?? "",
    CODE_TICKET_TTL_SECONDS: codeTicketTtl,
    CODE_STATUS_TIMEOUT_MS: codeStatusTimeoutMs,
    ARTIFACT_HOST_URL: artifacts.hostUrl,
    ARTIFACT_SIGNING_KEY: artifacts.signingKey,
    ARTIFACTS_DIR: read(source, "ARTIFACTS_DIR") ?? join(workspaceDir, ARTIFACT_DIR_NAME),
    ARTIFACT_INTERNAL_TOKEN: artifacts.internalToken,
    MEMORY_DATA_DIR: memory.dataDir,
    MEMORY_INTERNAL_TOKEN: memory.internalToken,
    MEMORY_MAX_FACTS_BYTES: memory.maxFactsBytes,
    DOCUMENTS_URL: documents.url,
    DOCUMENTS_TOKEN: documents.serviceToken,
    DOCUMENTS_INTERNAL_TOKEN: documents.internalToken,
    PROMPT_THROTTLE_LIMIT: readNumber(
      source,
      "PROMPT_THROTTLE_LIMIT",
      DEFAULT_PROMPT_THROTTLE_LIMIT,
      warn,
    ),
    CHAT_CONTEXT_SOFT_CAP: readTokenCap(
      source,
      "CHAT_CONTEXT_SOFT_CAP",
      DEFAULT_CONTEXT_SOFT_CAP,
      warn,
    ),
    FALLBACK_CHAIN_JSON: read(source, "FALLBACK_CHAIN_JSON") ?? "",
    FALLBACK_PAID_DAILY_TURNS: readFallbackPaidTurns(source, warn),
    FALLBACK_USAGE_DIR: read(source, "FALLBACK_USAGE_DIR") ?? join(workspaceDir, "chats", ".usage"),
    ...pets,
    ...accounts,
    ...vapid,
  }
}
