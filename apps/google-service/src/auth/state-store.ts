import { createHash, randomBytes } from "node:crypto"

/**
 * In-memory OAuth state + PKCE store (#106).
 *
 * - `state` is 256 bits of CSPRNG output (base64url), well above the
 *   128-bit contract floor; `verifier` is another 256-bit value whose S256
 *   challenge goes to Google. Neither ever leaves the service.
 * - Single use: `consume` removes the entry *before* the caller exchanges the
 *   code, so a replay (even a parallel one) finds nothing.
 * - Entries expire after 10 minutes (`STATE_TTL_MS` in env); expired entries
 *   are refused and pruned, and the map is capped so a flood cannot grow it.
 */
export interface PendingState {
  verifier: string
  challenge: string
  redirectUri: string
  createdAt: number
  grantGeneration?: number
}

export interface StateStoreOptions {
  now?: () => number
  ttlMs?: number
  /** Upper bound of live entries; the oldest is evicted when full. */
  maxEntries?: number
}

const STATE_BYTES = 32
const VERIFIER_BYTES = 32
const DEFAULT_TTL_MS = 10 * 60_000
const DEFAULT_MAX_ENTRIES = 64

/** RFC 7636 S256: base64url(sha256(ascii(verifier))). */
export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url")
}

export function randomState(): string {
  return randomBytes(STATE_BYTES).toString("base64url")
}

export function randomVerifier(): string {
  return randomBytes(VERIFIER_BYTES).toString("base64url")
}

export class StateStore {
  private readonly entries = new Map<string, PendingState>()
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly maxEntries: number

  constructor(options: StateStoreOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  }

  private prune(now: number): void {
    for (const [state, entry] of this.entries) {
      if (now - entry.createdAt >= this.ttlMs) this.entries.delete(state)
    }
  }

  /** Mints a new pair and remembers the verifier against the state. */
  create(redirectUri: string, grantGeneration?: number): { state: string; challenge: string } {
    const now = this.now()
    this.prune(now)
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    const state = randomState()
    const verifier = randomVerifier()
    const challenge = pkceChallenge(verifier)
    this.entries.set(state, { verifier, challenge, redirectUri, createdAt: now, ...(grantGeneration !== undefined ? { grantGeneration } : {}) })
    return { state, challenge }
  }

  /**
   * Single-use consumption: the entry is deleted first, then validated.
   * Returns `null` for unknown, replayed or expired states.
   */
  consume(state: string): PendingState | null {
    const entry = this.entries.get(state)
    if (entry === undefined) return null
    this.entries.delete(state)
    if (this.now() - entry.createdAt >= this.ttlMs) return null
    return entry
  }

  /** Live entry count (tests). */
  size(): number {
    return this.entries.size
  }
}
