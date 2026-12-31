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
import { supervise } from "./email-supervisor.mjs"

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

const supervisor = supervise({
  launch() {
    if (!ensureConfig()) {
      // Startup still waits for the existing configuration source.
      log("waiting for mcp/config.json from the BFF")
      return null
    }
    return spawn("email-mcp", [], { env: childEnv(), stdio: "inherit" })
  },
  log,
  finish() { process.exit(0) },
})

process.on("SIGTERM", () => supervisor.shutdown("SIGTERM"))
process.on("SIGINT", () => supervisor.shutdown("SIGINT"))

supervisor.start()
// Both files are replaced by rename, so poll the paths rather than inodes.
for (const path of [configPath, secretsPath]) {
  watchFile(path, { interval: 1000 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) {
      supervisor.changed()
    }
  })
}
