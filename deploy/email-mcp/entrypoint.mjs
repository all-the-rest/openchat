#!/usr/bin/env node
/**
 * Supervisor for the email MCP sidecar (issue #161).
 *
 * The BFF owns the mailbox store and renders two files onto the
 * `email-mcp-data` volume, mounted read-only here: `mcp/config.json` (the
 * upstream config, which names environment variables only) and
 * `mcp/secrets.json` (their values, mode 0600). This supervisor:
 *
 * - waits for the BFF to write `mcp/config.json` (the mount is read-only),
 *   then serves it;
 * - reads the secret values into the child's environment (never into argv,
 *   never into a log line, never back into the config file);
 * - restarts the MCP server when either file changes, because upstream reads
 *   its config once at startup.
 *
 * Nothing here prints a config or a secret: a restart logs one fixed line.
 */
import { spawn } from "node:child_process"
import { readFileSync, watchFile } from "node:fs"
import { join } from "node:path"

const root = process.env.EMAIL_MCP_CONFIG_DIR ?? "/data"
const mcpDir = join(root, "mcp")
const configPath = join(mcpDir, "config.json")
const secretsPath = join(mcpDir, "secrets.json")
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

function log(line) {
  process.stderr.write(`email-mcp-supervisor: ${line}\n`)
}

/** Reads one JSON object; a malformed file is an error that names no value. */
function readObject(path) {
  const text = readFileSync(path, "utf8")
  const value = JSON.parse(text)
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${path} is not a JSON object`)
  }
  return value
}

function ensureConfig() {
  try {
    readFileSync(configPath)
    return true
  } catch {
    return false
  }
}

function childEnv() {
  const env = { ...process.env, EMAIL_MCP_CONFIG: configPath }
  let secrets = {}
  try {
    secrets = readObject(secretsPath)
  } catch {
    // No secrets yet (or unreadable): the upstream server then fails its own
    // auth with a clear message instead of this supervisor guessing.
    return env
  }
  for (const [key, value] of Object.entries(secrets)) {
    if (!ENV_NAME.test(key) || typeof value !== "string") {
      log("ignored a malformed secret entry")
      continue
    }
    env[key] = value
  }
  return env
}

let child = null
let stopping = false
let pending = false

function start() {
  if (stopping) return
  if (!ensureConfig()) {
    // The BFF is the only writer of this read-only mount; it creates the
    // empty deny-by-default config at boot. Wait instead of failing a race.
    log("waiting for mcp/config.json from the BFF")
    setTimeout(start, 1000)
    return
  }
  child = spawn("email-mcp", [], { env: childEnv(), stdio: "inherit" })
  child.on("exit", (code, signal) => {
    child = null
    if (stopping) return
    if (pending) {
      pending = false
      start()
      return
    }
    log("email-mcp exited; restarting in 1s")
    setTimeout(start, 1000)
  })
  child.on("error", () => {
    log("email-mcp could not be started")
    process.exitCode = 1
  })
}

/** A config change replaces the running server, coalescing a burst of writes. */
function restart() {
  if (stopping) return
  if (child === null) {
    start()
    return
  }
  pending = true
  child.kill("SIGTERM")
}

function shutdown(signal) {
  stopping = true
  if (child !== null) child.kill(signal)
  process.exit(0)
}

process.on("SIGTERM", () => shutdown("SIGTERM"))
process.on("SIGINT", () => shutdown("SIGINT"))

start()
// Both files are replaced by rename, so poll the paths rather than inodes.
for (const path of [configPath, secretsPath]) {
  watchFile(path, { interval: 1000 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) {
      log("configuration changed; restarting email-mcp")
      restart()
    }
  })
}
