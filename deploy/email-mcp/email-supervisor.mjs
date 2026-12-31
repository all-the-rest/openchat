import { createHash } from "node:crypto"

// One owner of the child and its retry timer. The entrypoint supplies real
// timers/processes; the lifecycle tests drive the same transitions in memory.
export function supervise({ readSnapshot, launch, log, finish, acceptUnchanged = () => {}, delay = setTimeout, cancel = clearTimeout }) {
  let child = null
  let runningKey = null
  let retry = null
  let restarting = false
  let stopping = false

  function clearRetry() {
    if (retry !== null) cancel(retry)
    retry = null
  }

  function retryLater() {
    if (retry !== null || stopping) return
    const handle = delay(() => {
      // Ignore a superseded callback even if it was already queued.
      if (retry !== handle) return
      retry = null
      start()
    }, 1000)
    retry = handle
  }

  function start() {
    if (stopping || child !== null) return
    clearRetry()
    const snapshot = readSnapshot()
    if (!snapshot) {
      log("waiting for valid mail configuration from the BFF")
      retryLater()
      return
    }
    let next
    try {
      next = launch(snapshot)
    } catch {
      log("email-mcp could not be started")
      retryLater()
      return
    }
    if (!next) {
      log("email-mcp is not available yet")
      retryLater()
      return
    }
    child = next
    runningKey = snapshot.key
    next.on("error", () => log("email-mcp process error"))
    // 'close' also follows an asynchronous spawn error; signaling a live
    // process can emit 'error' without ending the child, so do not clear there.
    next.once("close", () => {
      if (child !== next) return
      child = null
      runningKey = null
      if (stopping) {
        finish()
      } else if (restarting) {
        restarting = false
        start()
      } else {
        log("email-mcp exited; restarting in 1s")
        retryLater()
      }
    })
  }

  function changed() {
    if (stopping || restarting) return
    if (child === null) {
      start()
      return
    }
    const candidate = readSnapshot()
    if (!candidate) return
    if (candidate.key === runningKey) {
      acceptUnchanged(candidate)
      return
    }
    restarting = true
    log("accepted mail configuration changed; restarting email-mcp")
    child.kill("SIGTERM")
  }

  function shutdown(signal) {
    if (stopping) return
    stopping = true
    clearRetry()
    if (child === null) finish()
    else child.kill(signal)
  }

  return { start, changed, shutdown }
}

// Structural and credential-reference validator. At runtime readMailRevision
// calls it using two immutable projections of one atomic envelope; legacy
// pairs are not a runtime source.
const ENV_NAME = /^EMAIL_MCP_[A-Z0-9_]+$/
const SECRET_FIELDS = ["passwordEnv", "accessTokenEnv", "refreshTokenEnv", "clientSecretEnv"]

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

export function readMailSnapshot(readConfig, readSecrets) {
  try {
    const rawConfig = readConfig()
    const rawSecrets = readSecrets()
    // A rename during collection must not combine two different reads.
    if (rawConfig !== readConfig() || rawSecrets !== readSecrets()) return null
    const config = JSON.parse(rawConfig)
    const secrets = JSON.parse(rawSecrets)
    if (!object(config) || !object(config.accounts) ||
        !object(config.security) || !object(config.security.send) ||
        !Array.isArray(config.security.send.allow) || !object(secrets)) return null
    const selected = {}
    for (const [key, value] of Object.entries(secrets)) {
      if (!ENV_NAME.test(key) || typeof value !== "string" || !value || value.includes("\0")) return null
    }
    for (const account of Object.values(config.accounts)) {
      if (!object(account)) return null
      for (const endpoint of [account.imap, account.smtp]) {
        if (!object(endpoint) || !object(endpoint.auth)) return null
        const auth = endpoint.auth
        if (typeof endpoint.host !== "string" || !endpoint.host ||
            !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535 ||
            typeof endpoint.secure !== "boolean" ||
            typeof auth.user !== "string" || !auth.user ||
            (auth.method !== "password" && auth.method !== "oauth2")) return null
        if (auth.method === "password" && !auth.passwordEnv) return null
        if (auth.method === "oauth2" && !auth.accessTokenEnv && !auth.refreshTokenEnv) return null
        for (const field of SECRET_FIELDS) {
          if (!(field in auth)) continue
          const key = auth[field]
          if (typeof key !== "string" || !ENV_NAME.test(key) || !Object.hasOwn(secrets, key)) return null
          selected[key] = secrets[key]
        }
      }
    }
    // Ignore orphaned secret entries when a valid config removes an account.
    // The deleted account cannot be restored by a stale extra env value.
    const normalized = JSON.stringify(config)
    return { config: normalized, secrets: selected, key: createHash("sha256").update(JSON.stringify([normalized, selected])).digest("hex") }
  } catch {
    return null
  }
}

/** Read a single atomic publication; never reconstruct a revision from the legacy pair. */
export function readMailRevision(readRevision) {
  try {
    const raw = readRevision()
    if (Buffer.byteLength(raw, "utf8") > 2 * 1024 * 1024) return null
    const envelope = JSON.parse(raw)
    if (!object(envelope) || envelope.version !== 1 ||
        typeof envelope.revision !== "string" || !/^[a-f0-9]{32}$/.test(envelope.revision)) return null
    // Reuse structural/reference checks over immutable in-memory bytes.
    const normalized = readMailSnapshot(
      () => JSON.stringify(envelope.config),
      () => JSON.stringify(envelope.secrets),
    )
    return normalized ? { ...normalized, revision: envelope.revision } : null
  } catch {
    return null
  }
}
