/**
 * BFF-owned pet store (#89, slice A).
 *
 * One 0600 JSON file in `chats/.pets` maps a principal to its records; sheets
 * live in `sheets/<user-key>/<pet-id>.png`. Both ids are derived here, so no
 * request value becomes a path component. Metadata writes go through a
 * sibling temp file and rename; a corrupt file starts empty (the load error is
 * reported) and is replaced wholesale by the next valid write.
 */
import { createHash, randomUUID } from "node:crypto"
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import {
  isPetSessionID,
  validatePetAtlas,
  type PetAtlasMetadata,
  type PetRecord,
} from "@openchat/contracts"
import { copyFileAtomic, mergeDirectory, treeBytes } from "./directory-merge"
import { PETS_CREATION_DIR_NAME } from "./pets-paths"

export const PETS_DIR_NAME = ".pets"
export const PETS_STORE_FILE = "pets.json"
export const PETS_SHEETS_DIR_NAME = "sheets"

/** Bounds; the BFF is authoritative, the UI only mirrors them for pre-hiding. */
export const DEFAULT_MAX_PETS_PER_USER = 20
export const DEFAULT_MAX_SHEET_BYTES = 8 * 1024 * 1024
export const DEFAULT_MAX_BYTES_PER_USER = 64 * 1024 * 1024

const DIR_MODE = 0o700
const FILE_MODE = 0o600
/** Generated ids and pre-existing record ids must be plain file-name tokens. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/

/** Derive an opaque, filesystem-safe directory key from the principal. */
export function petUserKey(user: string): string {
  return createHash("sha256").update(user).digest("hex").slice(0, 24)
}

interface Persisted {
  version: 1
  pets: Record<string, PetRecord[]>
}

function empty(): Persisted {
  return { version: 1, pets: {} }
}

function copy(value: PetRecord): PetRecord {
  return { ...value, atlas: { ...value.atlas } }
}

/**
 * Entry budget for the creation-tree walk. The byte cap does not bound the
 * entry count (empty files cost nothing), so an agent-written tree with very
 * many entries must not make the start route unresponsive. Once the budget is
 * spent the walk reports an unbounded size and the caller fails closed with the
 * quota error.
 */
const MAX_TREE_ENTRIES = 512

function isAtlas(value: unknown): value is PetAtlasMetadata {
  if (!value || typeof value !== "object") return false
  const atlas = value as Partial<PetAtlasMetadata>
  if (!Number.isSafeInteger(atlas.width) || !Number.isSafeInteger(atlas.height)) return false
  if (atlas.version !== 1 && atlas.version !== 2) return false
  const valid = validatePetAtlas(atlas.width as number, atlas.height as number)
  return valid.ok && valid.version === atlas.version
}

function isPetRecord(value: unknown): value is PetRecord {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<PetRecord>
  return (
    typeof row.id === "string" &&
    SAFE_ID.test(row.id) &&
    typeof row.name === "string" &&
    (row.description === undefined || typeof row.description === "string") &&
    isAtlas(row.atlas) &&
    (row.creationSessionID === undefined || isPetSessionID(row.creationSessionID)) &&
    typeof row.createdAt === "string" &&
    typeof row.updatedAt === "string"
  )
}

/** Create refusals carry a fixed code for the route to map to a status. */
export class PetsStoreFullError extends Error {
  readonly code = "pet_limit"

  constructor(max: number) {
    super(`Pet limit of ${max} reached`)
    this.name = "PetsStoreFullError"
  }
}

export class PetsStoreQuotaError extends Error {
  readonly code = "pet_storage_full"

  constructor(max: number) {
    super(`Pet storage limit of ${max} bytes reached`)
    this.name = "PetsStoreQuotaError"
  }
}

export class PetsStoreSheetTooLargeError extends Error {
  readonly code = "payload_too_large"

  constructor(max: number) {
    super(`Pet sheet must not exceed ${max} bytes`)
    this.name = "PetsStoreSheetTooLargeError"
  }
}

export interface PetsStoreOptions {
  /** The `.pets` directory; tests point this at a temporary directory. */
  dir: string
  now?: () => Date
  maxPerUser?: number
  maxSheetBytes?: number
  maxBytesPerUser?: number
}

export type PetCreateInput = Pick<
  PetRecord,
  "name" | "description" | "atlas" | "creationSessionID"
>
export type PetUpdateInput = Partial<Pick<PetRecord, "name" | "description">>

export interface PetsStore {
  /** The `.pets` directory: store file, sheets and creation sessions. */
  readonly dir: string
  /** Set when an existing store file could not be read or parsed (see push). */
  readonly loadError?: string
  list(user: string): PetRecord[]
  get(user: string, id: string): PetRecord | undefined
  create(user: string, input: PetCreateInput, sheet: Buffer): PetRecord
  update(user: string, id: string, patch: PetUpdateInput): PetRecord | undefined
  remove(user: string, id: string): boolean
  /** Raw sheet bytes for a record the caller has already checked ownership of. */
  readSheet(user: string, id: string): Buffer | undefined
  /**
   * Refuses a new pet-creation session when the principal's stored sheets,
   * pending creation area and `extraBytes` would cross the per-user cap.
   * Throws `PetsStoreQuotaError`; the creation area is bounded by the same
   * cap as the sheets.
   */
  assertCreationFits(user: string, extraBytes: number): void
  /** Delete-all (#109): drop one user's records and sheets. */
  clearUser(user: string): number
  /**
   * Merges one principal's records, sheets and creation area into another
   * (#94 slice B: the legacy `OPENCHAT_USER` data follows the first admin's id
   * without leaving its own key). Records are matched by id, files by path and
   * the per-user record/byte caps are enforced: the target never exceeds them,
   * and what does not fit stays under `from`. The source stays readable for a
   * rollback or Basic-mode boot.
   */
  merge(from: string, to: string): number
}

export function createPetsStore(options: PetsStoreOptions): PetsStore {
  const path = join(options.dir, PETS_STORE_FILE)
  const sheetsDir = join(options.dir, PETS_SHEETS_DIR_NAME)
  const now = options.now ?? (() => new Date())
  const maxPerUser = options.maxPerUser ?? DEFAULT_MAX_PETS_PER_USER
  const maxSheetBytes = options.maxSheetBytes ?? DEFAULT_MAX_SHEET_BYTES
  const maxBytesPerUser = options.maxBytesPerUser ?? DEFAULT_MAX_BYTES_PER_USER

  // A corrupt file starts empty, but the failure is recorded: a one-time data
  // migration must not mistake it for "no rows". Read first, classify after:
  // `existsSync` is false for EACCES on the containing directory.
  let state: Persisted = empty()
  let loadError: string | undefined
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Persisted>
    if (
      !parsed ||
      parsed.version !== 1 ||
      !parsed.pets ||
      typeof parsed.pets !== "object" ||
      Array.isArray(parsed.pets)
    ) {
      throw new Error("unexpected store shape")
    }
    state = {
      version: 1,
      pets: Object.fromEntries(
        Object.entries(parsed.pets)
          .filter(([, rows]) => Array.isArray(rows))
          .map(([user, rows]) => [
            user,
            (rows as unknown[]).filter(isPetRecord).map(copy),
          ]),
      ),
    }
  } catch (error) {
    // ENOENT is the only "empty store" case; a permission, I/O or parse error
    // is reported so a one-time data migration does not mistake it for "no rows".
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      loadError = PETS_STORE_FILE
      state = empty()
    }
  }

  function userSheetDir(user: string): string {
    return join(sheetsDir, petUserKey(user))
  }

  function creationRoot(user: string): string {
    return join(options.dir, PETS_CREATION_DIR_NAME, petUserKey(user))
  }

  function sheetPath(user: string, id: string): string {
    return join(userSheetDir(user), `${id}.png`)
  }

  function writeSheet(user: string, id: string, bytes: Buffer): string {
    const target = sheetPath(user, id)
    const directory = userSheetDir(user)
    mkdirSync(directory, { recursive: true, mode: DIR_MODE })
    chmodSync(directory, DIR_MODE)
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
    writeFileSync(temporary, bytes, { mode: FILE_MODE })
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, target)
    chmodSync(target, FILE_MODE)
    return target
  }

  /** Writes the given state; in-memory `state` changes only after success. */
  function persist(next: Persisted): void {
    mkdirSync(options.dir, { recursive: true, mode: DIR_MODE })
    const temporary = join(options.dir, `${PETS_STORE_FILE}.${process.pid}.${randomUUID()}.tmp`)
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: FILE_MODE })
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, path)
    chmodSync(path, FILE_MODE)
  }

  function replace(user: string, rows: PetRecord[]): void {
    const next = { ...state, pets: { ...state.pets, [user]: rows } }
    persist(next)
    state = next
  }

  function usedBytes(user: string): number {
    let total = 0
    for (const record of state.pets[user] ?? []) {
      try {
        total += statSync(sheetPath(user, record.id)).size
      } catch {
        // A sheet missing from disk counts as zero; the record stays reachable.
      }
    }
    return total
  }

  return {
    dir: options.dir,
    loadError,
    list: (user) => (state.pets[user] ?? []).map(copy),
    get: (user, id) => {
      const found = (state.pets[user] ?? []).find((row) => row.id === id)
      return found ? copy(found) : undefined
    },
    create: (user, input, sheet) => {
      const owned = state.pets[user] ?? []
      if (owned.length >= maxPerUser) throw new PetsStoreFullError(maxPerUser)
      if (sheet.byteLength > maxSheetBytes) {
        throw new PetsStoreSheetTooLargeError(maxSheetBytes)
      }
      if (usedBytes(user) + sheet.byteLength > maxBytesPerUser) {
        throw new PetsStoreQuotaError(maxBytesPerUser)
      }
      const timestamp = now().toISOString()
      const record: PetRecord = {
        ...input,
        atlas: { ...input.atlas },
        id: randomUUID(),
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      const target = writeSheet(user, record.id, sheet)
      try {
        replace(user, [...owned, record])
      } catch (error) {
        // The file exists but the record does not: best-effort rollback so a
        // failed write cannot leave an unreachable sheet behind.
        rmSync(target, { force: true })
        throw error
      }
      return copy(record)
    },
    update: (user, id, patch) => {
      const owned = state.pets[user] ?? []
      const found = owned.find((row) => row.id === id)
      if (!found) return undefined
      const updated: PetRecord = { ...found, ...patch, updatedAt: now().toISOString() }
      replace(user, owned.map((row) => (row === found ? updated : row)))
      return copy(updated)
    },
    remove: (user, id) => {
      const owned = state.pets[user] ?? []
      const kept = owned.filter((row) => row.id !== id)
      if (kept.length === owned.length) return false
      replace(user, kept)
      try {
        rmSync(sheetPath(user, id), { force: true })
      } catch {
        // The record is gone, so the sheet is unreachable even if unlink fails.
      }
      return true
    },
    readSheet: (user, id) => {
      if (!SAFE_ID.test(id)) return undefined
      try {
        return readFileSync(sheetPath(user, id))
      } catch {
        return undefined
      }
    },
    assertCreationFits: (user, extraBytes) => {
      // The pending creation area shares the cap: generated-but-not-imported
      // sheets count too.
      const creationBytes = treeBytes(creationRoot(user), { entries: MAX_TREE_ENTRIES })
      if (usedBytes(user) + creationBytes + extraBytes > maxBytesPerUser) {
        throw new PetsStoreQuotaError(maxBytesPerUser)
      }
    },
    clearUser: (user) => {
      const owned = state.pets[user] ?? []
      if (user in state.pets) {
        const pets = { ...state.pets }
        delete pets[user]
        const next = { ...state, pets }
        persist(next)
        state = next
      }
      // Also removes orphan sheets left by an interrupted write or reload.
      rmSync(userSheetDir(user), { recursive: true, force: true })
      rmSync(creationRoot(user), { recursive: true, force: true })
      return owned.length
    },
    merge: (from, to) => {
      if (!from || !to || from === to) return 0
      const target = state.pets[to] ?? []
      const known = new Set(target.map((row) => row.id))
      let bytes =
        usedBytes(to) + treeBytes(creationRoot(to), { entries: MAX_TREE_ENTRIES })
      const accepted: PetRecord[] = []
      for (const record of state.pets[from] ?? []) {
        if (known.has(record.id)) continue
        if (target.length + accepted.length >= maxPerUser) break
        const sheet = sheetPath(from, record.id)
        const size = statSync(sheet, { throwIfNoEntry: false })?.size ?? 0
        // A sheet over the cap is not adopted; it stays under `from`.
        if (size > maxSheetBytes) continue
        // Whole records only: one that does not fit stays under `from`.
        if (bytes + size > maxBytesPerUser) continue
        if (size > 0) {
          const destination = sheetPath(to, record.id)
          const existing = statSync(destination, { throwIfNoEntry: false })
          // An interrupted earlier merge may have left the sheet: accept it.
          if (!existing?.isFile()) {
            const copied = copyFileAtomic(sheet, destination)
            // A failed copy aborts the merge; the marker stays unwritten.
            if (!copied && statSync(destination, { throwIfNoEntry: false })?.isFile() !== true) {
              throw new Error(`could not copy the pet sheet for ${record.id}`)
            }
          }
        }
        accepted.push(copy(record))
        bytes += size
      }
      // The creation area shares the byte cap with the sheets.
      mergeDirectory(creationRoot(from), creationRoot(to), {
        maxBytes: maxBytesPerUser - bytes,
      })
      if (accepted.length === 0) return 0
      try {
        replace(to, [...target, ...accepted])
      } catch (error) {
        // No record points at the copied sheets: remove them again.
        for (const record of accepted) rmSync(sheetPath(to, record.id), { force: true })
        throw error
      }
      return accepted.length
    },
  }
}
