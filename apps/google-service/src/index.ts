import { createAuditor } from "./audit"
import { OAuthClient } from "./auth/oauth"
import { StateStore } from "./auth/state-store"
import { TokenStore } from "./auth/token-store"
import { loadGoogleEnv } from "./env"
import { GoogleApiClient } from "./google/client"
import { createGoogleApi, serveHttp } from "./http-api"
import { FixedWindowThrottle } from "./throttle"

/**
 * Entrypoint of the Google service (#106, slice A): connect plumbing only.
 * It loads the fail-closed env, builds one token store (single writer), the
 * OAuth client and the internal API, then serves on the internal port. The
 * `TokenSource` boundary (decision 6) is consumed by the MCP tools of slice
 * B; no HTTP route hands out access tokens. No secret is ever logged.
 */
const env = loadGoogleEnv()
const warn = (message: string) => console.warn(`[google-service] ${message}`)
const audit = createAuditor(warn)

const store = new TokenStore({ file: env.TOKEN_FILE, key: env.TOKEN_KEY })
// First read is the boot check: a wrong key or a corrupt token file must stop
// the process here instead of surfacing later as a mysteriously empty status.
// The message is fixed and names no value.
try {
  await store.load()
} catch {
  console.error(
    "[google-service] token store unreadable: check GOOGLE_TOKEN_KEY and the token file",
  )
  process.exit(1)
}
const state = new StateStore({ ttlMs: env.STATE_TTL_MS })
const oauth = new OAuthClient({
  clientId: env.CLIENT_ID,
  clientSecret: env.CLIENT_SECRET,
  timeoutMs: env.HTTP_TIMEOUT_MS,
})
const apiClient = new GoogleApiClient()

const app = createGoogleApi({
  internalToken: env.INTERNAL_TOKEN,
  clientId: env.CLIENT_ID,
  allowedOrigins: env.ALLOWED_ORIGINS,
  store,
  state,
  oauth,
  apiClient,
  audit,
  loginThrottle: new FixedWindowThrottle({ limit: 10, windowMs: 60_000 }),
  callbackThrottle: new FixedWindowThrottle({ limit: 20, windowMs: 60_000 }),
})

const server = await serveHttp(app, env.PORT)
console.log(`[google-service] listening on :${env.PORT}`)

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  server.close(() => process.exit(0))
}
process.once("SIGTERM", shutdown)
process.once("SIGINT", shutdown)
