import { constants } from "node:fs"
import { lstat, open, readFile } from "node:fs/promises"
import { join } from "node:path"
import type { EmailServerSettings } from "@openchat/contracts"
import {
  EmailError,
  writeAtomicFile,
  type StoredEmailSettings,
} from "./email-store-core"

/**
 * Renders the running sidecar's configuration (#161).
 *
 * The upstream package reads `EMAIL_MCP_CONFIG` (a path) and resolves every
 * credential through an environment variable named in the file: `passwordEnv`,
 * `accessTokenEnv`, `refreshTokenEnv`, `clientSecretEnv`. So `config.json`
 * carries names only; the secret values and config share one atomic
 * revision envelope. The supervisor separates them at process start.
 * Nothing here ever receives the encryption key or the raw store.
 */

export interface RenderedEmailMcp {
  config: Record<string, unknown>
  secrets: Record<string, string>
}

export function renderEmailMcp(record: StoredEmailSettings): RenderedEmailMcp {
  const accounts: Record<string, unknown> = {}
  const secrets: Record<string, string> = {}
  for (const account of record.accounts) {
    // The stable id is the account name, so a renamed label never changes
    // what a tool call addresses.
    const prefix = `EMAIL_MCP_${account.id.toUpperCase()}`
    const auth: Record<string, unknown> = {
      method: account.authKind,
      user: account.username,
    }
    const secret = account.secret
    if (account.authKind === "password") {
      auth.passwordEnv = `${prefix}_PASSWORD`
      if (secret.password) secrets[`${prefix}_PASSWORD`] = secret.password
    } else {
      if (secret.accessToken) {
        auth.accessTokenEnv = `${prefix}_ACCESS_TOKEN`
        secrets[`${prefix}_ACCESS_TOKEN`] = secret.accessToken
      }
      if (secret.refreshToken) {
        auth.refreshTokenEnv = `${prefix}_REFRESH_TOKEN`
        secrets[`${prefix}_REFRESH_TOKEN`] = secret.refreshToken
      }
      if (secret.clientSecret) {
        auth.clientSecretEnv = `${prefix}_CLIENT_SECRET`
        secrets[`${prefix}_CLIENT_SECRET`] = secret.clientSecret
      }
      if (secret.clientId) auth.clientId = secret.clientId
      if (secret.tokenUrl) auth.tokenUrl = secret.tokenUrl
      if (secret.scope) auth.scope = secret.scope
    }
    const endpoint = (settings: EmailServerSettings) => ({
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      auth,
    })
    accounts[account.id] = {
      imap: endpoint(account.imap),
      smtp: endpoint(account.smtp),
      draftsFolder: account.draftsFolder,
      sentFolder: account.sentFolder,
      allowDelete: account.allowDelete,
    }
  }
  return {
    config: {
      accounts,
      security: { send: { ...record.policy } },
      // stderr audit lines never carry a secret or a message body.
      audit: { stderr: true },
    },
    secrets,
  }
}

/** Atomically publish one complete canonical owner revision. Repeating the
 * same revision is a no-op, including after process restart. No legacy-pair
 * fallback: a mixed file pair is not an authoritative publication.
 */
export async function writeEmailSidecar(
  mcpDir: string,
  record: StoredEmailSettings,
): Promise<void> {
  if (record.revision === undefined || !/^[a-f0-9]{32}$/.test(record.revision)) {
    throw new EmailError("unavailable", "The email sidecar revision is missing")
  }
  const rendered = renderEmailMcp(record)
  const file = join(mcpDir, "revision.json")
  const text = `${JSON.stringify({ version: 1, revision: record.revision, ...rendered })}\n`
  try {
    const existing = await lstat(file).catch(() => null)
    if (existing?.isFile() && (existing.mode & 0o777) === 0o600 && (await readFile(file, "utf8").catch(() => null)) === text) return
    await writeAtomicFile(file, text)
  } catch {
    throw new EmailError("unavailable", "The email sidecar configuration could not be written")
  }
}

/** A separate read-only status volume acknowledges the exact live revision.
 * Missing, stale, future or malformed status never claims runtime readiness.
 */
export async function readEmailSidecarReady(statusDir: string, revision: string, now = Date.now()): Promise<boolean> {
  try {
    // The sidecar writes this volume, so bound the read and reject symlinks,
    // even if its status writer is faulty. Never follow it into BFF data.
    const handle = await open(join(statusDir, "status.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    let raw: string
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > 1024) return false
      const bytes = Buffer.alloc(1025)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
      if (bytesRead > 1024) return false
      raw = bytes.subarray(0, bytesRead).toString("utf8")
    } finally {
      await handle.close()
    }
    const status = JSON.parse(raw) as Record<string, unknown> | null
    if (!status || status.version !== 1 || status.revision !== revision || status.ready !== true ||
        typeof status.updatedAt !== "number" || !Number.isFinite(status.updatedAt)) return false
    const age = now - status.updatedAt
    return age >= 0 && age <= 20_000
  } catch {
    return false
  }
}
