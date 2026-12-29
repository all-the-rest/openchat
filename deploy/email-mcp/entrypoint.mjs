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
 * - restarts only when a valid accepted snapshot changes, because upstream
 *   reads its config once at startup. #339 tracks atomic source publication.
 *
 * Nothing here prints a config or a secret: a restart logs one fixed line.
 */
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, watchFile, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readMailSnapshot, supervise } from "./email-supervisor.mjs"

const root = process.env.EMAIL_MCP_CONFIG_DIR ?? "/data"
const mcpDir = join(root, "mcp")
const sourceConfigPath = join(mcpDir, "config.json")
const secretsPath = join(mcpDir, "secrets.json")

function log(line) {
  process.stderr.write(`email-mcp-supervisor: ${line}\n`)
}

// The volume is read-only. Stage only the non-secret accepted configuration
// in a private tmpfs directory; credentials are the matching env snapshot.
function launch(snapshot) {
  const local = mkdtempSync(join(tmpdir(), "openchat-email-"))
  const configPath = join(local, "config.json")
  const cleanup = () => {
    try { rmSync(local, { recursive: true, force: true }) } catch {}
  }
  try {
    writeFileSync(configPath, snapshot.config, { mode: 0o600 })
    const env = { ...process.env, EMAIL_MCP_CONFIG: configPath }
    for (const [key, value] of Object.entries(snapshot.secrets)) env[key] = value
    const child = spawn("email-mcp", [], { env, stdio: "inherit" })
    child.once("close", cleanup)
    return child
  } catch (error) {
    cleanup()
    throw error
  }
}

const supervisor = supervise({
  readSnapshot: () => readMailSnapshot(
    () => readFileSync(sourceConfigPath, "utf8"),
    () => readFileSync(secretsPath, "utf8"),
  ),
  launch,
  log,
  finish: () => process.exit(0),
})

process.on("SIGTERM", () => supervisor.shutdown("SIGTERM"))
process.on("SIGINT", () => supervisor.shutdown("SIGINT"))

supervisor.start()
// Both files are replaced by rename, so poll the paths rather than inodes.
for (const path of [sourceConfigPath, secretsPath]) {
  watchFile(path, { interval: 1000 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) {
      supervisor.changed()
    }
  })
}
