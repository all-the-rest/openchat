/**
 * BFF-owned pet store (#89, slice A).
 *
 * One 0600 JSON file in `chats/.pets` maps an authenticated principal to its
 * records; sheets live in `sheets/<user-key>/<pet-id>.png` (0700 dir, 0600
 * file). Both ids are derived here — the principal is hashed to a key and the
 * pet id is generated — so no request value ever becomes a path component.
 * Metadata writes go through a sibling temp file and rename; a corrupt record
 * file starts empty and is replaced wholesale by the next valid write.
 */
import { createHash, randomUUID } from "node:crypto"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import {
  isPetSessionID,
  validatePetAtlas,
  type PetAtlasMetadata,
  type PetRecord,
} from "@openchat/contracts"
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

/**
 * Summed file bytes below a directory; unreadable entries count as zero.
 * `budget` is shared across the recursion (see MAX_TREE_ENTRIES).
 */
function treeBytes(directory: string, budget = { entries: MAX_TREE_ENTRIES }): number {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const entry of entries) {
    if (budget.entries <= 0) return Number.POSITIVE_INFINITY
    budget.entries -= 1
    const path = join(directory, entry.name)
    if (entry.isDirectory()) total += treeBytes(path, budget)
    else if (entry.isFile()) {
      try {
        total += statSync(path).size
      } catch {
        // A vanished file counts as zero, like a missing sheet.
      }
    }
  }
  return total
}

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
}

export function createPetsStore(options: PetsStoreOptions): PetsStore {
  const path = join(options.dir, PETS_STORE_FILE)
  const sheetsDir = join(options.dir, PETS_SHEETS_DIR_NAME)
  const now = options.now ?? (() => new Date())
  const maxPerUser = options.maxPerUser ?? DEFAULT_MAX_PETS_PER_USER
  const maxSheetBytes = options.maxSheetBytes ?? DEFAULT_MAX_SHEET_BYTES
  const maxBytesPerUser = options.maxBytesPerUser ?? DEFAULT_MAX_BYTES_PER_USER

  // A corrupt file starts empty: a bad record must never wedge pets, and the
  // next valid write replaces the file wholesale.
  let state: Persisted = empty()
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Persisted>
      if (
        parsed &&
        parsed.version === 1 &&
        parsed.pets &&
        typeof parsed.pets === "object" &&
        !Array.isArray(parsed.pets)
      ) {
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
      }
    } catch {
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
      // Sheets are counted by `usedBytes`; the pending creation area is walked
      // here so generated-but-not-imported sheets cannot escape the same cap.
      if (usedBytes(user) + treeBytes(creationRoot(user)) + extraBytes > maxBytesPerUser) {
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
      // Pet-creation session directories are the user's data too (#89 slice D).
      rmSync(creationRoot(user), {
        recursive: true,
        force: true,
      })
      return owned.length
    },
  }
}
