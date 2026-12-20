/**
 * One-time import of the pre-#94 account store (#94, slice B).
 *
 * The account store used to live in the agent-shared chats tree
 * (`chats/.accounts`), where a prompt-injected agent could rewrite the admin
 * digest. It now lives on a BFF-only volume (`ACCOUNT_STORE_DIR`). On the
 * first boot with an empty target, an existing legacy store is copied over.
 *
 * After the import an import record makes the legacy directory read-only
 * history: a rollback image keeps writing it, and those writes are
 * deliberately not re-imported (see docs/implementation/62-accounts.md). A
 * non-empty target without that record is a conflict and stops the boot
 * instead of guessing which store is authoritative.
 *
 * The copied store is validated before the record is written: a corrupt
 * legacy file must not mark the import complete, or every later boot would
 * fail until an operator repaired the target by hand. On a validation failure
 * the copy is removed and no record is written, so a repaired legacy store is
 * imported on the next boot.
 *
 * The legacy directory is agent-writable, so a successful import warns with
 * the imported emails and the admin count: an operator who ran an untrusted
 * agent before the upgrade must verify the accounts and rotate credentials.
 * `OPENCHAT_ACCOUNTS_IMPORT=off` skips the import entirely and boots with the
 * fresh BFF-only store.
 */
import { randomUUID } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join, resolve } from "node:path"
import { createAccountStore } from "./account-store"
import { ACCOUNT_STORE_FILE } from "./account-store-file"
import { PRINCIPAL_MIGRATION_FILE } from "./principal-migration"

export const ACCOUNT_IMPORT_FILE = "legacy-import.json"

const DIR_MODE = 0o700
const FILE_MODE = 0o600

/** Writes one file atomically: temp sibling, then rename. */
function copyAtomic(from: string, to: string): void {
  const temporary = `${to}.${process.pid}.${randomUUID()}.tmp`
  try {
    copyFileSync(from, temporary)
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, to)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

export interface ImportLegacyAccountStoreOptions {
  /** The BFF-only account directory (`ACCOUNT_STORE_DIR`). */
  targetDir: string
  /** The old agent-shared directory (`chats/.accounts`). */
  legacyDir: string
  /** `OPENCHAT_ACCOUNTS_IMPORT`: false skips the import (default true). */
  enabled?: boolean
  now?: () => Date
  log?: (message: string) => void
  /** Trust warning after a successful import; receives no secret. */
  warn?: (message: string) => void
}

/**
 * Imports the legacy store when the target has none yet. Returns true when
 * this call imported it. Throws on a conflict (both stores present, no import
 * record and different content) or a corrupt copied store, so the boot stops
 * loudly instead of marking a broken import complete.
 */
export function importLegacyAccountStore(
  options: ImportLegacyAccountStoreOptions,
): boolean {
  if (options.enabled === false) return false
  // A deployment that still points ACCOUNT_STORE_DIR at the old location has
  // nothing to import; the import record would otherwise land in the legacy
  // directory itself.
  if (resolve(options.legacyDir) === resolve(options.targetDir)) return false
  const legacy = join(options.legacyDir, ACCOUNT_STORE_FILE)
  if (!existsSync(legacy)) return false
  const importFile = join(options.targetDir, ACCOUNT_IMPORT_FILE)
  if (existsSync(importFile)) return false

  const target = join(options.targetDir, ACCOUNT_STORE_FILE)
  if (existsSync(target)) {
    // A previous import may have crashed after the copy but before the record:
    // an identical file finishes it, anything else is a real conflict.
    if (!readFileSync(target).equals(readFileSync(legacy))) {
      throw new Error(
        `ACCOUNT_STORE_DIR already holds ${ACCOUNT_STORE_FILE} and the legacy ` +
          `${legacy} exists without an import record; reconcile them before booting`,
      )
    }
  } else {
    mkdirSync(options.targetDir, { recursive: true, mode: DIR_MODE })
  }
  chmodSync(options.targetDir, DIR_MODE)
  if (!existsSync(target)) copyAtomic(legacy, target)

  // Validate before recording: an unreadable or corrupt store must stay a
  // retryable boot failure, never a completed import.
  let store
  try {
    store = createAccountStore({ dir: options.targetDir })
  } catch (error) {
    // The target is byte-identical to the legacy file, so removing it loses
    // nothing and lets the next boot retry after the legacy is repaired.
    rmSync(target, { force: true })
    throw error
  }

  // The migration marker moves with the store, so a merged deployment does
  // not merge a second time in the new location.
  const legacyMarker = join(options.legacyDir, PRINCIPAL_MIGRATION_FILE)
  const targetMarker = join(options.targetDir, PRINCIPAL_MIGRATION_FILE)
  if (existsSync(legacyMarker) && !existsSync(targetMarker)) {
    copyAtomic(legacyMarker, targetMarker)
  }

  const record = {
    version: 1,
    source: options.legacyDir,
    importedAt: (options.now?.() ?? new Date()).toISOString(),
  }
  writeFileSync(importFile, `${JSON.stringify(record)}\n`, { mode: FILE_MODE })
  chmodSync(importFile, FILE_MODE)
  options.log?.(`imported the account store from ${legacy}`)

  const users = store.users()
  const admins = users.filter((user) => user.role !== "user").length
  // Counts and the source path only: account emails are personal data and
  // must not land in the boot log (#189).
  options.warn?.(
    `imported ${users.length} account(s), ${admins} admin(s) from the ` +
      `agent-writable legacy store ${legacy}. Verify these accounts; ` +
      "if an untrusted agent could write that directory, rotate their credentials.",
  )
  return true
}
