/**
 * BFF-owned Web Push subscription store (#76).
 *
 * One 0600 JSON file beside the other workspace stores. Writes go to a temp
 * file in the same directory and rename over the record, so a crash cannot
 * leave a half-written subscription list. Records carry `userId` now so #94
 * can map accounts without a data migration; dedupe is by user + endpoint.
 */
import { randomUUID } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type {
  PushPreferences,
  PushSubscriptionInput,
  PushSubscriptionRecord,
} from "@openchat/contracts"
import { DEFAULT_PUSH_PREFERENCES } from "@openchat/contracts"

export const PUSH_DIR_NAME = ".push"
export const PUSH_STORE_FILE = "subscriptions.json"
/** Bound per user so a lost device cannot grow the record without limit. */
export const DEFAULT_MAX_PUSH_SUBSCRIPTIONS_PER_USER = 20

const DIR_MODE = 0o700
const FILE_MODE = 0o600

interface Persisted {
  version: 1
  preferences: Record<string, PushPreferences>
  subscriptions: PushSubscriptionRecord[]
}

function empty(): Persisted {
  return { version: 1, preferences: {}, subscriptions: [] }
}

function copyPreferences(value: PushPreferences): PushPreferences {
  return { ...value }
}

function copySubscription(value: PushSubscriptionRecord): PushSubscriptionRecord {
  return { ...value, keys: { ...value.keys } }
}

export interface PushStoreOptions {
  /** The `.push` directory; tests point this at a temporary directory. */
  dir: string
  now?: () => Date
  /** Defaults to `DEFAULT_MAX_PUSH_SUBSCRIPTIONS_PER_USER`. */
  maxPerUser?: number
}

export interface PushStore {
  list(user: string): PushSubscriptionRecord[]
  all(): PushSubscriptionRecord[]
  upsert(user: string, input: PushSubscriptionInput): PushSubscriptionRecord
  remove(user: string, endpoint: string): boolean
  /** Delete-all (#109): drop one user's subscriptions and preferences. */
  clearUser(user: string): number
  getPreferences(user: string): PushPreferences
  setPreferences(user: string, preferences: PushPreferences): PushPreferences
}

export function createPushStore(options: PushStoreOptions): PushStore {
  const path = join(options.dir, PUSH_STORE_FILE)
  const now = options.now ?? (() => new Date())
  const maxPerUser = options.maxPerUser ?? DEFAULT_MAX_PUSH_SUBSCRIPTIONS_PER_USER
  // A corrupt file starts empty: a bad record must never wedge subscriptions,
  // and the next valid write replaces the file wholesale.
  let state: Persisted = empty()
  if (existsSync(path)) {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Persisted
      if (parsed && Array.isArray(parsed.subscriptions)) {
        state = {
          version: 1,
          preferences: Object.fromEntries(
            Object.entries(parsed.preferences ?? {})
              .filter(([, value]) => value !== null && typeof value === "object")
              .map(([user, value]) => {
                const source = value as Partial<PushPreferences>
                return [user, {
                  enabled: source.enabled === true,
                  turns: source.turns !== false,
                  automations: source.automations !== false,
                  permissions: source.permissions !== false,
                } satisfies PushPreferences]
              }),
          ),
          subscriptions: parsed.subscriptions.filter(
            (row) => row && typeof row.endpoint === "string" && typeof row.userId === "string",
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
    const temporary = join(options.dir, `${PUSH_STORE_FILE}.${process.pid}.${randomUUID()}.tmp`)
    writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: FILE_MODE })
    chmodSync(temporary, FILE_MODE)
    renameSync(temporary, path)
    chmodSync(path, FILE_MODE)
  }

  return {
    list: (user) =>
      state.subscriptions
        .filter((row) => row.userId === user)
        .map(copySubscription),
    all: () => state.subscriptions.map(copySubscription),
    upsert: (user, input) => {
      const existing = state.subscriptions.filter((row) => row.userId === user)
      const duplicate = existing.find((row) => row.endpoint === input.endpoint)
      if (duplicate) {
        if (
          duplicate.keys.p256dh === input.keys.p256dh &&
          duplicate.keys.auth === input.keys.auth
        ) {
          return copySubscription(duplicate)
        }
        const updated: PushSubscriptionRecord = {
          ...duplicate,
          keys: { ...input.keys },
          updatedAt: now().toISOString(),
        }
        const next = {
          ...state,
          subscriptions: state.subscriptions.map((row) =>
            row === duplicate ? updated : row,
          ),
        }
        persist(next)
        state = next
        return copySubscription(updated)
      }
      const record: PushSubscriptionRecord = {
        userId: user,
        endpoint: input.endpoint,
        keys: { ...input.keys },
        createdAt: now().toISOString(),
        updatedAt: now().toISOString(),
      }
      const kept = existing.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const next = {
        ...state,
        subscriptions: [
          ...state.subscriptions.filter((row) => row.userId !== user),
          ...(maxPerUser > 1 ? kept.slice(-(maxPerUser - 1)) : []),
          record,
        ],
      }
      persist(next)
      state = next
      return copySubscription(record)
    },
    remove: (user, endpoint) => {
      const subscriptions = state.subscriptions.filter(
        (row) => !(row.userId === user && row.endpoint === endpoint),
      )
      if (subscriptions.length === state.subscriptions.length) return false
      const next = { ...state, subscriptions }
      persist(next)
      state = next
      return true
    },
    clearUser: (user) => {
      const subscriptions = state.subscriptions.filter((row) => row.userId !== user)
      const removed = state.subscriptions.length - subscriptions.length
      if (removed === 0 && !(user in state.preferences)) return 0
      const preferences = { ...state.preferences }
      delete preferences[user]
      const next = { ...state, subscriptions, preferences }
      persist(next)
      state = next
      return removed
    },
    getPreferences: (user) =>
      copyPreferences({ ...DEFAULT_PUSH_PREFERENCES, ...(state.preferences[user] ?? {}) }),
    setPreferences: (user, preferences) => {
      const stored = copyPreferences(preferences)
      const next = { ...state, preferences: { ...state.preferences, [user]: stored } }
      persist(next)
      state = next
      return copyPreferences(stored)
    },
  }
}
