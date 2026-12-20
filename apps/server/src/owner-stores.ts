/**
 * Per-owner views over the deployment-global BFF stores (#187).
 *
 * Memory, artifact and document data used to be one directory for every
 * account: any signed-in user could list, read, export or delete another
 * user's data. The stores themselves stay single-owner file stores; this
 * module selects the instance for the authenticated principal of the current
 * request (`runWithHansUser` context set by the auth middleware).
 *
 * - The owner (the bootstrap/admin account, or the legacy principal in Basic
 *   mode) keeps the legacy directory, so existing history stays visible
 *   without a copy or a migration.
 * - Every other account gets `<root>/owners/<sha256(principal)>`, created on
 *   first use.
 * - A call without a principal context (internal sidecar routes, background
 *   work that did not inherit one) resolves to the owner's store; the
 *   internal routes assert their caller's principal separately before they
 *   reach the store.
 *
 * The principal id is opaque and never used as a path segment; the hash keeps
 * the directory layout independent of the id's alphabet and length.
 */
import { createHash } from "node:crypto"
import { join } from "node:path"
import { currentHansUser } from "@openchat/opencode"
import { ArtifactDocumentStore } from "./artifacts-documents-store"
import { ArtifactStore } from "./artifacts-store"
import { createMemoryStore } from "./memory-store"

/** Subdirectory of a store root that holds non-owner accounts. */
export const OWNERS_DIR_NAME = "owners"

interface OwnerCandidate {
  id: string
  role: string
  disabledAt?: string
}

/**
 * The account that keeps the legacy store directories: the first account ever
 * created (the bootstrap admin), else the legacy single-user principal (Basic
 * mode has no account store).
 *
 * Deliberately independent of role and enabled state. Deriving it from "the
 * current super-admin" would move every legacy memory, artifact and document
 * to another account when the owner is demoted or disabled and the BFF
 * restarts. The store is append-ordered and does not delete established
 * accounts, so the first entry is stable.
 */
export function resolveOwnerPrincipal(
  accountStore: { users(): OwnerCandidate[] } | undefined,
  fallback: string,
): string {
  return accountStore?.users()[0]?.id ?? fallback
}

/** One directory name per principal: hex sha256, truncated to 32 characters. */
export function ownerStoreKey(principal: string): string {
  return createHash("sha256").update(principal).digest("hex").slice(0, 32)
}

export function ownerStoreDir(rootDir: string, principal: string): string {
  return join(rootDir, OWNERS_DIR_NAME, ownerStoreKey(principal))
}

/**
 * The signed-URL namespace for one request: empty for the owner (legacy
 * directory), the owner key for everyone else. It must agree with the
 * directory `createOwnedStore` selects, or a URL would point at another
 * account's bytes.
 */
export function ownerStoreNamespace(
  ownerPrincipal: string | undefined,
  principal: string | undefined,
): string {
  if (!principal || ownerPrincipal === undefined || principal === ownerPrincipal) return ""
  return ownerStoreKey(principal)
}

export interface OwnedStoreOptions<T extends object> {
  /**
   * The account that owns the legacy directory. Undefined means every caller
   * is an owner (tests and single-user deployments without accounts).
   */
  ownerPrincipal?: string
  /** Root directory; owner data lives there, other owners below `owners/`. */
  rootDir: string
  /** The store instance over `rootDir` (the pre-#187 layout). */
  legacy: T
  /** Builds an isolated instance for one principal's directory. */
  create: (dir: string) => T
  /** Principal source; defaults to the authenticated Hans/BFF principal. */
  principal?: () => string | undefined
}

/**
 * A transparent proxy that dispatches every property access to the store of
 * the current principal. Method values are bound to the selected store, so
 * `this`-using implementations stay correct.
 */
export function createOwnedStore<T extends object>(options: OwnedStoreOptions<T>): T {
  const principalOf = options.principal ?? currentHansUser
  const stores = new Map<string, T>()

  const select = (): T => {
    const principal = principalOf()
    if (!principal || options.ownerPrincipal === undefined || principal === options.ownerPrincipal) {
      return options.legacy
    }
    const key = ownerStoreKey(principal)
    let store = stores.get(key)
    if (store === undefined) {
      store = options.create(ownerStoreDir(options.rootDir, principal))
      stores.set(key, store)
    }
    return store
  }

  return new Proxy(options.legacy, {
    get(target, property, receiver) {
      const store = select()
      const value = Reflect.get(store, property, store)
      return typeof value === "function" ? value.bind(store) : value
    },
    set(target, property, value) {
      return Reflect.set(select(), property, value)
    },
    has(target, property) {
      return Reflect.has(select(), property)
    },
  })
}

export interface MemoryStoresOptions {
  rootDir: string
  ownerPrincipal?: string
  maxFactsBytes?: number
  principal?: () => string | undefined
}

/** Owner-scoped memory store: one fact/audit/index file set per account. */
export function createOwnedMemoryStore(options: MemoryStoresOptions) {
  const legacy = createMemoryStore({
    dir: options.rootDir,
    maxFactsBytes: options.maxFactsBytes,
  })
  return createOwnedStore({
    ownerPrincipal: options.ownerPrincipal,
    rootDir: options.rootDir,
    legacy,
    principal: options.principal,
    create: (dir) => createMemoryStore({ dir, maxFactsBytes: options.maxFactsBytes }),
  })
}

export interface ArtifactStoresOptions {
  rootDir: string
  ownerPrincipal?: string
  now?: () => number
  principal?: () => string | undefined
}

/** Owner-scoped content-addressed artifact store. */
export function createOwnedArtifactStore(options: ArtifactStoresOptions): ArtifactStore {
  const legacy = new ArtifactStore({ dir: options.rootDir, now: options.now })
  return createOwnedStore({
    ownerPrincipal: options.ownerPrincipal,
    rootDir: options.rootDir,
    legacy,
    principal: options.principal,
    create: (dir) => new ArtifactStore({ dir, now: options.now }),
  })
}

/** Owner-scoped document lineage store over the same per-owner directory. */
export function createOwnedArtifactDocumentStore(
  options: ArtifactStoresOptions & { artifacts: ArtifactStore },
): ArtifactDocumentStore {
  const legacy = new ArtifactDocumentStore({
    dir: options.rootDir,
    now: options.now,
    artifacts: options.artifacts,
  })
  return createOwnedStore({
    ownerPrincipal: options.ownerPrincipal,
    rootDir: options.rootDir,
    legacy,
    principal: options.principal,
    create: (dir) =>
      new ArtifactDocumentStore({
        dir,
        now: options.now,
        // The shared artifact proxy resolves the same principal, so both
        // halves of one save land in that owner's directory.
        artifacts: options.artifacts,
      }),
  })
}
