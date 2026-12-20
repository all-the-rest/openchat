import type { AppsResponse } from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import type { AppsSnapshot } from "@openchat/opencode"

/** A polling UI must not reach the host more than once per 10 s. */
export const APPS_CACHE_MS = 10_000

/** Reads the host's app surface; the default calls `backend.listApps`. */
export type AppsProbe = () => Promise<AppsSnapshot>

export interface AppsCacheOptions {
  probe: AppsProbe
  /** Injected clock for tests. */
  now?: () => number
  /** Cache lifetime; injectable so tests need not wait 10 s. */
  ttlMs?: number
}

/**
 * One short-lived read of the host's app surface, shared by `/api/apps` and
 * `/api/info` so the two never probe twice for one page load. A completed
 * answer — including "the host has no such surface" — is cached; a failure is
 * not, so a transient outage does not pin a 502 for the whole window.
 * Concurrent cold readers share one in-flight probe instead of racing.
 */
export class AppsCache {
  private readonly probe: AppsProbe
  private readonly now: () => number
  private readonly ttlMs: number
  /**
   * One entry per principal (#187): the probe runs inside the caller's Hans
   * identity context, so the answer may differ per user and must never be
   * served to another. The empty key keeps deployment-wide callers working.
   */
  private readonly cached = new Map<string, { at: number; value: AppsResponse }>()
  private readonly inflight = new Map<string, Promise<AppsResponse>>()
  /** Bumped by `invalidate`, so a probe that lost a race cannot cache its answer. */
  private generation = 0

  constructor(options: AppsCacheOptions) {
    this.probe = options.probe
    this.now = options.now ?? (() => Date.now())
    this.ttlMs = options.ttlMs ?? APPS_CACHE_MS
  }

  async get(principal = ""): Promise<AppsResponse> {
    const at = this.now()
    const cached = this.cached.get(principal)
    if (cached && at - cached.at < this.ttlMs) return cached.value
    const running = this.inflight.get(principal)
    if (running) return running

    const generation = this.generation
    const pending = this.load().then((value) => {
      // An action ran while this probe was in flight, so the answer is already
      // stale: read again instead of pinning it for a full window.
      if (generation === this.generation) this.cached.set(principal, { at, value })
      return value
    })
    this.inflight.set(principal, pending)
    try {
      return await pending
    } finally {
      if (this.inflight.get(principal) === pending) this.inflight.delete(principal)
    }
  }

  /** Drops every snapshot; a connect/disconnect has changed the host. */
  invalidate(): void {
    this.cached.clear()
    this.inflight.clear()
    this.generation += 1
  }

  private async load(): Promise<AppsResponse> {
    try {
      const snapshot = await this.probe()
      return { available: true, servers: snapshot.servers, skills: snapshot.skills }
    } catch (error) {
      // A host that has no app surface is a deployment fact, not a failure:
      // the UI hides the entry instead of showing an error it cannot fix.
      if (error instanceof BackendError && error.code === "unsupported") {
        return { available: false, servers: [], skills: [] }
      }
      throw error
    }
  }
}

/**
 * The `/api/info` form of the same probe. It never throws, so an unreachable
 * host still boots and answers; `available` is then false.
 */
export async function probeApps(cache: AppsCache, principal = ""): Promise<boolean> {
  try {
    return (await cache.get(principal)).available
  } catch {
    return false
  }
}
