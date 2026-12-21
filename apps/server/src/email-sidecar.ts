import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { EmailServerSettings } from "@openchat/contracts"
import {
  EmailError,
  emptyEmailSettings,
  writeAtomicFile,
  type StoredEmailSettings,
} from "./email-store-core"

/**
 * Renders the running sidecar's configuration (#161).
 *
 * The upstream package reads `EMAIL_MCP_CONFIG` (a path) and resolves every
 * credential through an environment variable named in the file: `passwordEnv`,
 * `accessTokenEnv`, `refreshTokenEnv`, `clientSecretEnv`. So `config.json`
 * carries names only and `secrets.json` carries the values; the sidecar's
 * supervisor (deploy/email-mcp/entrypoint.mjs) joins them at process start.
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

/**
 * Writes the two files the sidecar supervisor reads. Called only for the
 * active principal: another user's store must never replace them.
 */
export async function writeEmailSidecar(
  mcpDir: string,
  record: StoredEmailSettings,
): Promise<void> {
  const rendered = renderEmailMcp(record)
  try {
    await writeAtomicFile(join(mcpDir, "config.json"), `${JSON.stringify(rendered.config, null, 2)}\n`)
    await writeAtomicFile(join(mcpDir, "secrets.json"), `${JSON.stringify(rendered.secrets, null, 2)}\n`)
  } catch {
    throw new EmailError("unavailable", "The email sidecar configuration could not be written")
  }
}

/**
 * Creates the sidecar's inputs at BFF boot so the sidecar can start before the
 * first mailbox exists. The sidecar's mount is read-only and it runs as the
 * same unprivileged user as the BFF, so the BFF alone writes these 0600 files.
 * An existing config (a real mailbox set) is never replaced.
 */
export function ensureEmailSidecarFiles(mcpDir: string): void {
  mkdirSync(mcpDir, { recursive: true, mode: 0o700 })
  const files: Array<[string, string]> = [
    ["config.json", `${JSON.stringify(renderEmailMcp(emptyEmailSettings()).config, null, 2)}\n`],
    ["secrets.json", "{}\n"],
  ]
  for (const [name, text] of files) {
    const path = join(mcpDir, name)
    if (existsSync(path)) continue
    writeFileSync(path, text, { mode: 0o600 })
  }
}
