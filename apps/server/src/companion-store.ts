/**
 * BFF-owned Companion store (#69).
 *
 * One 0600 JSON file beside the other workspace stores. Writes go to a temp
 * file in the same directory and rename over the record, so a crash cannot
 * leave a half-written Companion list. Records are grouped by authenticated
 * principal; the cap bounds what one account can create.
 */
import { randomUUID } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Companion } from "@openchat/contracts"

export const COMPANION_DIR_NAME = ".companions"
export const COMPANION_STORE_FILE = "companions.json"
/** Bound per user so one account cannot grow the record without limit. */
export const DEFAULT_MAX_COMPANIONS_PER_USER = 20

const DIR_MODE = 0o700
const FILE_MODE = 0o600

interface Persisted {
  version: 1
  companions: Record<string, Companion[]>
}

function empty(): Persisted {
  return { version: 1, companions: {} }
}

function copy(value: Companion): Companion {
  return {
    ...value,
    ...(value.frozenScheduleIDs ? { frozenScheduleIDs: [...value.frozenScheduleIDs] } : {}),
  }
}

function isCompanion(value: unknown): value is Companion {
  if (!value || typeof value !== "object") return false
  const row = value as Partial<Companion>
  return (
    typeof row.id === "string" &&
    typeof row.agentID === "string" &&
    typeof row.sessionID === "string" &&
    typeof row.displayName === "string" &&
    typeof row.createdAt === "string" &&
    typeof row.updatedAt === "string" &&
    (row.petID === undefined || typeof row.petID === "string") &&
    (row.petNickname === undefined || typeof row.petNickname === "string") &&
    (row.systemPrompt === undefined || typeof row.systemPrompt === "string") &&
    (row.frozenScheduleIDs === undefined ||
      (Array.isArray(row.frozenScheduleIDs) &&
        row.frozenScheduleIDs.every((id) => typeof id === "string")))
  )
}

/** A create refused by the per-user cap; routes map it to a conflict. */
export class CompanionStoreFullError extends Error {
  readonly code = "companion_limit"

  constructor(user: string, max: number) {
    super(`Companion limit of ${max} reached for ${user}`)
    this.name = "CompanionStoreFullError"
  }
}

export interface CompanionStoreOptions {
  /** The `.companions` directory; tests point this at a temporary directory. */
  dir: string
  now?: () => Date
  /** Defaults to `DEFAULT_MAX_COMPANIONS_PER_USER`. */
  maxPerUser?: number
}

/** Create input carries everything except the BFF-generated id and timestamps. */
export type CompanionCreateInput = Omit<Companion, "id" | "createdAt" | "updatedAt">

export type CompanionUpdateInput = Partial<
  Pick<Companion, "displayName" | "petID" | "petNickname" | "systemPrompt" | "frozenScheduleIDs">
>

export interface CompanionStore {
  list(user: string): Companion[]
  get(user: string, id: string): Companion | undefined
  create(user: string, input: CompanionCreateInput): Companion
  update(user: string, id: string, patch: CompanionUpdateInput): Companion | undefined
  remove(user: string, id: string): boolean
  /** Delete-all (#109): drop one user's records without touching other users. */
  clearUser(user: string): number
}

export function createCompanionStore(options: CompanionStoreOptions): CompanionStore {
  const path = join(options.dir, COMPANION_STORE_FILE)
  const now = options.now ?? (() => new Date())
  const maxPerUser = options.maxPerUser ?? DEFAULT_MAX_COMPANIONS_PER_USER
  // A corrupt file starts empty: a bad record must never wedge Companions, and
  // the next valid write replaces the file wholesale.
  let state: Persisted = empty()
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Persisted>
      if (parsed && parsed.version === 1 && parsed.companions && typeof parsed.companions === "object") {
        state = {
          version: 1,
          companions: Object.fromEntries(
            Object.entries(parsed.companions)
              .filter(([, rows]) => Array.isArray(rows))
              .map(([user, rows]) => [
                user,
                (rows as unknown[]).filter(isCompanion).map(copy),
              ]),
          ),
        }
      }
    } catch {
      state = empty()
    }
  }

  /** Writes the given state; the in-memory `state` changes only after success. */
  function persist(next: Persisted): void {
    mkdirSync(options.dir, { recursive: true, mode: DIR_MODE })
    const temporary = join(options.dir, `${COMPANION_STORE_FILE}.${process.pid}.${randomUUID()}.tmp`)
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: FILE_MODE })
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, path)
    chmodSync(path, FILE_MODE)
  }

  function replace(user: string, rows: Companion[]): void {
    const next = { ...state, companions: { ...state.companions, [user]: rows } }
    persist(next)
    state = next
  }

  return {
    list: (user) => (state.companions[user] ?? []).map(copy),
    get: (user, id) => {
      const found = (state.companions[user] ?? []).find((row) => row.id === id)
      return found ? copy(found) : undefined
    },
    create: (user, input) => {
      const owned = state.companions[user] ?? []
      if (owned.length >= maxPerUser) throw new CompanionStoreFullError(user, maxPerUser)
      const timestamp = now().toISOString()
      const record: Companion = {
        ...input,
        id: randomUUID(),
        createdAt: timestamp,
        updatedAt: timestamp,
      }
      replace(user, [...owned, record])
      return copy(record)
    },
    update: (user, id, patch) => {
      const owned = state.companions[user] ?? []
      const found = owned.find((row) => row.id === id)
      if (!found) return undefined
      const updated: Companion = { ...found, ...patch, updatedAt: now().toISOString() }
      replace(user, owned.map((row) => (row === found ? updated : row)))
      return copy(updated)
    },
    remove: (user, id) => {
      const owned = state.companions[user] ?? []
      const kept = owned.filter((row) => row.id !== id)
      if (kept.length === owned.length) return false
      replace(user, kept)
      return true
    },
    clearUser: (user) => {
      const owned = state.companions[user] ?? []
      if (owned.length === 0) {
        if (!(user in state.companions)) return 0
        const next = { ...state, companions: { ...state.companions } }
        delete next.companions[user]
        persist(next)
        state = next
        return 0
      }
      const companions = { ...state.companions }
      delete companions[user]
      const next = { ...state, companions }
      persist(next)
      state = next
      return owned.length
    },
  }
}
