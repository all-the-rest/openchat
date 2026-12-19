/**
 * Account configuration (#94, slice A).
 *
 * `OPENCHAT_ADMIN_EMAIL` names the bootstrap super-admin's login identity.
 * It is optional: when unset it derives from `OPENCHAT_USER` as
 * `<user>@localhost`, so an existing single-user deployment needs no new
 * value and the documented default keeps working. Kept out of `env.ts` so the
 * loader stays within the file-length budget.
 */
import { join } from "node:path"
import { isValidEmail, normalizeEmail } from "./account-email"
import { ACCOUNT_DIR_NAME } from "./account-store"
import { read, type EnvSource } from "./env-parse"

export interface AccountEnv {
  /** Normalized email of the first super-admin; never empty. */
  OPENCHAT_ADMIN_EMAIL: string
  /**
   * The BFF-only account store (#94). Defaults beside the workspace; a
   * deployment mounts a dedicated volume here so no agent container can
   * rewrite the admin digest.
   */
  ACCOUNT_STORE_DIR: string
  /**
   * One-time import of the old agent-shared account store (#94). `off` skips
   * it and boots with the fresh BFF-only store; the legacy directory is left
   * untouched.
   */
  OPENCHAT_ACCOUNTS_IMPORT: boolean
}

export function loadAccountEnv(
  source: EnvSource,
  mode: "session" | "basic" | "header" = "session",
  workspaceDir = process.cwd(),
): AccountEnv {
  const user = read(source, "OPENCHAT_USER") ?? "owner"
  const configured = read(source, "OPENCHAT_ADMIN_EMAIL")
  const email = normalizeEmail(configured ?? `${user}@localhost`)
  // Basic mode never reads the admin identity, so a bad value must not block
  // the documented rollback path; session and header modes bootstrap the first
  // admin from it.
  if (mode !== "basic" && !isValidEmail(email)) {
    // Names the variable only; the supplied value is never echoed.
    throw new Error(
      "OPENCHAT_ADMIN_EMAIL must be one email address " +
        "(set it explicitly when OPENCHAT_USER cannot form one)",
    )
  }
  return {
    OPENCHAT_ADMIN_EMAIL: email,
    ACCOUNT_STORE_DIR: read(source, "ACCOUNT_STORE_DIR") ?? join(workspaceDir, ACCOUNT_DIR_NAME),
    // Opt-out, default on: only an explicit off/0/false/no skips the import.
    OPENCHAT_ACCOUNTS_IMPORT: !["off", "0", "false", "no"].includes(
      read(source, "OPENCHAT_ACCOUNTS_IMPORT")?.toLowerCase() ?? "",
    ),
  }
}
