import { createAuditor } from "./audit"
import { OAuthClient, OAuthClientSet } from "./auth/oauth"
import { StateStore } from "./auth/state-store"
import { TokenSource } from "./auth/token-source"
import { TokenStore } from "./auth/token-store"
import { loadGoogleEnv } from "./env"
import { CalendarApi } from "./google/calendar-api"
import { GoogleApiClient } from "./google/client"
import { GmailApi } from "./google/gmail-api"
import { createGoogleApi, serveHttp } from "./http-api"
import { ImportTokenStore } from "./import/import-token"
import { calendarCall } from "./mcp/calendar"
import { gmailCall } from "./mcp/gmail"
import { serveGoogleMcp } from "./mcp/server"
import { FixedWindowThrottle } from "./throttle"

/**
 * Entrypoint of the Google service (#106). It loads the fail-closed env,
 * builds one token store (single writer), the OAuth client, the `TokenSource`
 * boundary (decision 6: no HTTP route hands out access tokens) and serves two
 * listeners: 8805 for `/internal/google/*` and 8806 for the Gmail/Calendar MCP
 * paths, each with its own bearer. No secret is ever logged.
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
// The Desktop client is optional: it only exists for imported CLI consents.
const desktopOAuth =
  env.DESKTOP_CLIENT_ID !== null && env.DESKTOP_CLIENT_SECRET !== null
    ? new OAuthClient({
        clientId: env.DESKTOP_CLIENT_ID,
        clientSecret: env.DESKTOP_CLIENT_SECRET,
        timeoutMs: env.HTTP_TIMEOUT_MS,
      })
    : null
const oauthSet = new OAuthClientSet({ web: oauth, desktop: desktopOAuth })
const importTokens = new ImportTokenStore({ file: env.IMPORT_TOKEN_FILE })
const apiClient = new GoogleApiClient()
const tokens = new TokenSource({
  store,
  oauth: oauthSet,
  webConfigured: env.CONFIGURED,
  desktopConfigured: env.DESKTOP_CLIENT_ID !== null,
  clientIds: { web: env.CLIENT_ID, ...(env.DESKTOP_CLIENT_ID !== null ? { desktop: env.DESKTOP_CLIENT_ID } : {}) },
  skewMs: env.REFRESH_SKEW_MS,
  audit,
})
const toolConfig = {
  allowDirectSend: env.GMAIL_ALLOW_DIRECT_SEND,
  defaultTimeZone: env.DEFAULT_TIMEZONE,
}

const app = createGoogleApi({
  internalToken: env.INTERNAL_TOKEN,
  clientId: env.CLIENT_ID,
  configured: env.CONFIGURED,
  desktopConfigured: env.DESKTOP_CLIENT_ID !== null,
  desktopClientId: env.DESKTOP_CLIENT_ID,
  allowedOrigins: env.ALLOWED_ORIGINS,
  store,
  state,
  oauth,
  import: { tokens: importTokens, oauth: oauthSet },
  apiClient,
  audit,
  loginThrottle: new FixedWindowThrottle({ limit: 10, windowMs: 60_000 }),
  callbackThrottle: new FixedWindowThrottle({ limit: 20, windowMs: 60_000 }),
})

const server = await serveHttp(app, env.PORT)
console.log(`[google-service] listening on :${env.PORT}`)

const mcpServer = await serveGoogleMcp(env.MCP_PORT, {
  gmail: {
    token: env.GMAIL_MCP_TOKEN,
    call: gmailCall({ tokens, gmail: new GmailApi(apiClient), config: toolConfig, audit }),
  },
  calendar: {
    token: env.CALENDAR_MCP_TOKEN,
    call: calendarCall({ tokens, calendar: new CalendarApi(apiClient), config: toolConfig, audit }),
  },
})
console.log(`[google-service] MCP listening on :${env.MCP_PORT}`)

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  let open = 2
  const done = () => {
    open -= 1
    if (open === 0) process.exit(0)
  }
  server.close(done)
  mcpServer.close(done)
}
process.once("SIGTERM", shutdown)
process.once("SIGINT", shutdown)
