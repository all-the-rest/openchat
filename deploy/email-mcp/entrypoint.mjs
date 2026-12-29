#!/usr/bin/env node
/**
 * Supervisor for the email MCP sidecar (issue #161).
 *
 * The BFF owns the mailbox store and publishes a single revision.json envelope
 * onto a read-only volume. The config has env-var names, and the same atomic
 * revision contains the corresponding credentials. Only the config is staged
 * into tmpfs; values are passed to the child environment, never argv/logs.
 *
 * The supervisor waits for a coherent revision, and restarts only on an
 * actual accepted configuration change. No legacy pair fallback.
 *
 * Nothing here prints a config or a secret: a restart logs one fixed line.
 */
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, renameSync, rmSync, watchFile, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { readMailRevision, supervise } from "./email-supervisor.mjs"
import { createStatusTracker } from "./email-status.mjs"

const root = process.env.EMAIL_MCP_CONFIG_DIR ?? "/data"
const mcpDir = join(root, "mcp")
const revisionPath = join(mcpDir, "revision.json")
const statusDir = process.env.EMAIL_MCP_STATUS_DIR ?? "/data/status"

function log(line) {
  process.stderr.write(`email-mcp-supervisor: ${line}\n`)
}

// A separate writable mount contains only readiness metadata. No status
// writer can replace the read-only credential/config publication.
const tracker = createStatusTracker({
  probe: async () => {
    const port = Number(process.env.EMAIL_MCP_HTTP_PORT ?? "8807")
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1000), redirect: "error" })
    await response.body?.cancel().catch(() => undefined)
    return response.ok
  },
  publish(status) {
    const temporary = join(statusDir, `.status-${randomUUID()}.tmp`)
    try {
      writeFileSync(temporary, JSON.stringify(status) + "\n", { mode: 0o600, flag: "wx" })
      renameSync(temporary, join(statusDir, "status.json"))
    } catch (error) {
      try { rmSync(temporary, { force: true }) } catch {}
      throw error
    }
  },
  log,
})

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
    // Never inherit orphan mailbox credentials from a parent environment.
    for (const key of Object.keys(env)) {
      if (/^EMAIL_MCP_MAIL_[A-F0-9]{16}_(PASSWORD|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET)$/.test(key)) delete env[key]
    }
    for (const [key, value] of Object.entries(snapshot.secrets)) env[key] = value
    const child = spawn("email-mcp", [], { env, stdio: "inherit" })
    child.once("close", cleanup)
    tracker.launched(snapshot, child)
    return child
  } catch (error) {
    cleanup()
    throw error
  }
}

const supervisor = supervise({
  readSnapshot: () => readMailRevision(() => readFileSync(revisionPath, "utf8")),
  launch,
  acceptUnchanged: tracker.unchanged,
  log,
  finish: () => process.exit(0),
})

process.on("SIGTERM", () => supervisor.shutdown("SIGTERM"))
process.on("SIGINT", () => supervisor.shutdown("SIGINT"))

supervisor.start()
// The one commit-point file is replaced by rename: poll the path, including
// inode changes, so same-size/same-mtime replacements cannot be missed.
watchFile(revisionPath, { interval: 1000 }, (current, previous) => {
  if (current.ino !== previous.ino || current.ctimeMs !== previous.ctimeMs ||
      current.mtimeMs !== previous.mtimeMs || current.size !== previous.size) {
    supervisor.changed()
  }
})
