/**
 * One-time principal merge (#94, slice B).
 *
 * Before accounts existed the authenticated principal was the `OPENCHAT_USER`
 * string ("owner"). Session mode now authenticates as the account id
 * (`u_<random>`), and the BFF stores that key records by principal (push,
 * Companions, pets). This makes the first admin's id see the legacy rows too,
 * without removing them: a rollback to the previous image or a Basic-mode boot
 * still authenticates as `OPENCHAT_USER` and must keep its data.
 *
 * It runs once per source principal, guarded by a marker beside the account
 * store that records every completed merge (source, target and timestamp).
 * Merging on every boot would resurrect rows the admin deleted under the
 * account id and keep feeding the legacy push copies. The marker is written
 * only after every store merged, so a crash retries the (idempotent by id)
 * merge on the next boot. A marker that exists but cannot be read stops the
 * merge: re-merging could resurrect deleted rows, which is worse than leaving
 * the legacy rows unmerged.
 *
 * Only `index.ts` calls it, and only in session mode. Basic mode keeps
 * authenticating as `OPENCHAT_USER`, so nothing is merged there.
 */
import { randomUUID } from "node:crypto"
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { CompanionStore } from "./companion-store"
import type { PetsStore } from "./pets-store"
import type { PushStore } from "./push-store"

export const PRINCIPAL_MIGRATION_FILE = "principal-migration.json"

const DIR_MODE = 0o700
const FILE_MODE = 0o600

export interface PrincipalStores {
  push: PushStore
  companions: CompanionStore
  pets: PetsStore
}

export interface PrincipalMigrationResult {
  /** Push subscriptions copied (an existing target subscription wins). */
  push: number
  /** Companion records appended. */
  companions: number
  /** Pet records appended (sheets and creation files copy separately). */
  pets: number
}

/** One completed merge: which legacy principal now lives under which account. */
export interface PrincipalMergeRecord {
  sourceId: string
  targetId: string
  /** ISO timestamp of the completed merge. */
  migratedAt: string
}

export type PrincipalMarkerState =
  | { state: "absent" }
  | { state: "done"; merges: PrincipalMergeRecord[] }
  | { state: "unreadable" }

function isMergeRecord(value: unknown): value is PrincipalMergeRecord {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<PrincipalMergeRecord>
  return (
    typeof row.sourceId === "string" &&
    row.sourceId.length > 0 &&
    typeof row.targetId === "string" &&
    row.targetId.length > 0 &&
    typeof row.migratedAt === "string"
  )
}

/** Reads the marker without creating anything; never throws. */
export function readPrincipalMarker(dir: string): PrincipalMarkerState {
  const path = join(dir, PRINCIPAL_MIGRATION_FILE)
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { state: "absent" }
      : { state: "unreadable" }
  }
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; merges?: unknown }
    if (parsed?.version === 1 && Array.isArray(parsed.merges) && parsed.merges.every(isMergeRecord)) {
      return { state: "done", merges: parsed.merges }
    }
  } catch {
    // Invalid JSON is handled like an invalid shape below.
  }
  return { state: "unreadable" }
}

function writePrincipalMarker(dir: string, merges: PrincipalMergeRecord[]): void {
  mkdirSync(dir, { recursive: true, mode: DIR_MODE })
  const path = join(dir, PRINCIPAL_MIGRATION_FILE)
  const temporary = join(dir, `${PRINCIPAL_MIGRATION_FILE}.${process.pid}.${randomUUID()}.tmp`)
  writeFileSync(temporary, `${JSON.stringify({ version: 1, merges })}\n`, { mode: FILE_MODE })
  chmodSync(temporary, FILE_MODE)
  renameSync(temporary, path)
  chmodSync(path, FILE_MODE)
}

/**
 * Rewrites the interim marker shape `{version, targetId, migratedAt}` (written
 * before the marker recorded its source) into the current shape, attributing
 * it to the legacy principal that existed when it was written. Idempotent and
 * silent for a missing or already-current marker; a malformed marker is left
 * alone so the merge still stops on it.
 */
export function upgradePrincipalMarker(dir: string, legacySource: string): void {
  if (!legacySource) return
  const path = join(dir, PRINCIPAL_MIGRATION_FILE)
  let raw: string
  try {
    raw = readFileSync(path, "utf8")
  } catch {
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return
  }
  if (!parsed || typeof parsed !== "object") return
  const row = parsed as { version?: unknown; targetId?: unknown; migratedAt?: unknown }
  if (
    row.version !== 1 ||
    typeof row.targetId !== "string" ||
    row.targetId.length === 0 ||
    typeof row.migratedAt !== "string"
  ) {
    return
  }
  writePrincipalMarker(dir, [
    { sourceId: legacySource, targetId: row.targetId, migratedAt: row.migratedAt },
  ])
}

/**
 * The principal pair the app may treat as merged for `sourceId`: every source
 * merged into the same target as that source. `undefined` when this source was
 * never merged, or when the target account is gone or disabled (then the
 * legacy rows must keep delivering instead of being suppressed).
 */
export function mergedPrincipalFor(
  marker: PrincipalMarkerState,
  sourceId: string,
  isActiveAccount: (id: string) => boolean,
): { target: string; legacy: string[] } | undefined {
  if (marker.state !== "done") return undefined
  const own = marker.merges.find((entry) => entry.sourceId === sourceId)
  if (!own || !isActiveAccount(own.targetId)) return undefined
  return {
    target: own.targetId,
    legacy: marker.merges
      .filter((entry) => entry.targetId === own.targetId)
      .map((entry) => entry.sourceId),
  }
}

export interface PrincipalMigrationOptions {
  /** Directory holding the marker; `ACCOUNT_STORE_DIR` in production. */
  markerDir: string
  now?: () => Date
  warn?: (message: string) => void
}

/** How many source rows have no counterpart under the target (cap-limited). */
function countMissing<T>(source: T[], target: T[], key: (row: T) => string): number {
  const known = new Set(target.map(key))
  return source.filter((row) => !known.has(key(row))).length
}

/**
 * Merges the legacy principal into `to` once per `from`. Returns the merge
 * result on the boot that completed it, `null` when this source was already
 * merged, the marker cannot be read, a legacy store did not load, or there is
 * nothing to do.
 */
export function migratePrincipalOnce(
  from: string,
  to: string,
  stores: PrincipalStores,
  options: PrincipalMigrationOptions,
): PrincipalMigrationResult | null {
  if (!from || !to || from === to) return null
  const marker = readPrincipalMarker(options.markerDir)
  if (marker.state === "unreadable") {
    options.warn?.("principal migration marker is unreadable; not merging again")
    return null
  }
  if (marker.state === "done" && marker.merges.some((entry) => entry.sourceId === from)) {
    return null
  }
  // A store that failed to load starts empty: merging now would write the
  // marker over rows that are still on disk but unreadable, and they would
  // never be merged again. Fail closed and retry after the operator repairs it.
  const unreadable = [
    stores.push.loadError ? "push" : "",
    stores.companions.loadError ? "companions" : "",
    stores.pets.loadError ? "pets" : "",
  ].filter(Boolean)
  if (unreadable.length > 0) {
    options.warn?.(
      `principal migration skipped: ${unreadable.join(", ")} store could not be read; ` +
        "repair it and restart",
    )
    return null
  }

  const result: PrincipalMigrationResult = {
    push: stores.push.merge(from, to),
    companions: stores.companions.merge(from, to),
    pets: stores.pets.merge(from, to),
  }
  const pending =
    countMissing(stores.push.list(from), stores.push.list(to), (row) => row.endpoint) +
    countMissing(stores.companions.list(from), stores.companions.list(to), (row) => row.id) +
    countMissing(stores.pets.list(from), stores.pets.list(to), (row) => row.id)
  if (pending > 0) {
    options.warn?.(
      `principal migration is partial: ${pending} legacy rows stay unmerged ` +
        "(per-user caps); they remain readable under the legacy principal",
    )
  }

  const record: PrincipalMergeRecord = {
    sourceId: from,
    targetId: to,
    migratedAt: (options.now?.() ?? new Date()).toISOString(),
  }
  const merges = marker.state === "done" ? [...marker.merges, record] : [record]
  writePrincipalMarker(options.markerDir, merges)
  return result
}
