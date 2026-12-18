import { createServer } from "node:http"
import { join } from "node:path"
import { FakeBackend, FakeHostSwitch, HansBackend, LiveBackend } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import { ACCOUNT_DIR_NAME, createAccountStore } from "./account-store"
import { bootstrapAdminAccount } from "./account-bootstrap"
import { createApp } from "./app"
import { reportChatFileOrphans } from "./chat-files-audit"
import { loadEnv } from "./env"
import { authSettings } from "./middleware"
import { createNodeRequestHandler } from "./node-adapter"
import { FixedWindowThrottle } from "./throttle"

const config = loadEnv()

// The account store lives beside the other workspace stores. Creating the
// first super-admin is a boot action (like the chat-file audit below), not a
// `createApp` side effect: tests and embedded uses of the app must never write
// to a deployment's account store. A corrupt store throws here and stops the
// boot instead of being re-bootstrapped.
const accountStore = createAccountStore({
  dir: join(config.WORKSPACE_DIR, "chats", ACCOUNT_DIR_NAME),
})
await bootstrapAdminAccount(accountStore, {
  email: config.OPENCHAT_ADMIN_EMAIL,
  password: config.OPENCHAT_PASSWORD,
  passwordHash: config.OPENCHAT_PASSWORD_HASH,
})

const backend: ChatBackend =
  config.BACKEND_MODE === "live"
    ? new LiveBackend({
        baseUrl: config.OPENCODE_URL,
        username: config.OPENCODE_USERNAME,
        password: config.OPENCODE_PASSWORD,
        workspace: config.WORKSPACE_DIR,
      })
    : config.BACKEND_MODE === "hans"
      ? new HansBackend({
          baseUrl: config.HANS_URL,
          username: config.HANS_USERNAME,
          password: config.HANS_PASSWORD,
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

// One settings/throttle pair for both the app (middleware + login route) and
// the node adapter's pre-buffering gate: a second throttle would split the
// basic-mode failure budget across two buckets.
const settings = authSettings(config)
const loginThrottle = new FixedWindowThrottle()
const app = createApp({ config, backend, authSettings: settings, loginThrottle })

const handleRequest = createNodeRequestHandler({
  config,
  settings,
  loginThrottle,
  fetch: async (request, env) => app.fetch(request, env),
})

// Read-only boot audit: names chat directories without a session and files
// without metadata. It never deletes, and a host that cannot list sessions
// (offline at boot) must not block the listen.
void backend
  .listSessions()
  .then((sessions) =>
    reportChatFileOrphans({
      workspaceDir: config.WORKSPACE_DIR,
      sessionIDs: sessions.map((session) => session.id),
    }),
  )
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

// The observer owns a host subscription and reconnect timers; a discarded app
// instance must stop them, not just close the listener.
let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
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
