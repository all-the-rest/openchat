/**
 * Email MCP configuration for the BFF (issue #161).
 *
 * Kept out of `env.ts` for the file-length budget and read at boot like the
 * Google service client. The BFF owns the mailbox store and renders the
 * sidecar's config; the sidecar itself only ever sees the rendered files.
 */
import { join } from "node:path"
import { read, readSecret, type EnvSource } from "./env-parse"

export interface EmailEnv {
  /** BFF-only directory: the encrypted per-user store and the rendered sidecar files. */
  EMAIL_DATA_DIR: string
  /** Where the sidecar reads the atomic revision envelope. */
  EMAIL_MCP_DIR: string
  /** Separate read-only readiness status volume (no credentials). */
  EMAIL_MCP_STATUS_DIR: string
  /** Base64 32-byte AES-256-GCM key; empty disables the email surface. */
  EMAIL_SECRET_KEY: string
}

const KEY_BYTES = 32

/** True when `value` is a base64 string of exactly 32 bytes. */
export function isEmailSecretKey(value: string): boolean {
  try {
    return Buffer.from(value, "base64").length === KEY_BYTES
  } catch {
    return false
  }
}

/**
 * Reads `EMAIL_DATA_DIR`, `EMAIL_MCP_DIR`, `EMAIL_MCP_STATUS_DIR` and `EMAIL_SECRET_KEY`.
 *
 * The email surface is off when the key is unset. A configured directory
 * without a key, or a key that is not 32 base64-encoded bytes, refuses boot:
 * a half configuration would either lose the mailboxes on restart or store
 * them under a key nobody chose. Messages name variables only, never values.
 */
export function loadEmailEnv(
  source: EnvSource,
  accountStoreDir: string,
): EmailEnv {
  const configuredDir = read(source, "EMAIL_DATA_DIR")
  const configuredMcpDir = read(source, "EMAIL_MCP_DIR")
  const configuredStatusDir = read(source, "EMAIL_MCP_STATUS_DIR")
  const key = readSecret(source, "EMAIL_SECRET_KEY") ?? ""
  const dataDir = configuredDir ?? join(accountStoreDir, "email")
  if (key.length === 0) {
    if (configuredDir !== undefined || configuredMcpDir !== undefined || configuredStatusDir !== undefined) {
      throw new Error(
        "EMAIL_DATA_DIR/EMAIL_MCP_DIR/EMAIL_MCP_STATUS_DIR are set but EMAIL_SECRET_KEY is missing",
      )
    }
    return { EMAIL_DATA_DIR: dataDir, EMAIL_MCP_DIR: join(dataDir, "mcp"), EMAIL_MCP_STATUS_DIR: join(dataDir, "mcp-status"), EMAIL_SECRET_KEY: "" }
  }
  if (!isEmailSecretKey(key)) {
    throw new Error("EMAIL_SECRET_KEY must be 32 base64-encoded bytes")
  }
  return {
    EMAIL_DATA_DIR: dataDir,
    EMAIL_MCP_DIR: configuredMcpDir ?? join(dataDir, "mcp"),
    EMAIL_MCP_STATUS_DIR: configuredStatusDir ?? join(dataDir, "mcp-status"),
    EMAIL_SECRET_KEY: key,
  }
}
