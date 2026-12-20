import { createHash, timingSafeEqual } from "node:crypto"
import type { Hono } from "hono"
import {
  MEMORY_KINDS, MEMORY_REASON_MAX_CHARS, MEMORY_STATUS, MEMORY_TRUST,
  memoryUpdateInputSchema, memoryWriteInputSchema,
} from "@openchat/contracts"
import type {
  MemoryAuditEntry, MemoryFact, MemoryOp, MemoryOpResult, MemoryUpdateInput,
} from "@openchat/contracts"
import { INTERNAL_PRINCIPAL_SCOPES } from "@openchat/contracts/internal-principal"
import type { AppEnv } from "./app"
import { readInternalPrincipal, runAsPrincipal } from "./internal-principal"
import type { PrincipalAccounts } from "./internal-principal"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE, INVALID_JSON, invalidMessage, jsonError, payloadTooLarge, readJson,
} from "./http"
import { clientAddress } from "./middleware"
import { MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE, MemoryStoreFullError } from "./memory-files"
import { createMemoryInvalidator } from "./memory-instructions"
import type { MemoryInvalidator } from "./memory-instructions"
import type { createMemoryStore } from "./memory-store"
import { FixedWindowThrottle } from "./throttle"

export { createMemoryInvalidator, MAX_ACTIVE_MEMORY_SESSIONS } from "./memory-instructions"
export type { MemoryInstructionTarget, MemoryInvalidator } from "./memory-instructions"

/**
 * HTTP layer for option-B memory. `POST /internal/memory` is the thin MCP
 * client's single write/read path; `/api/memory` is the owner's override view.
 * Both talk to the same BFF-owned store, so there is one writer and one layout.
 */
export const INTERNAL_MEMORY_PATH = "/internal/memory"
export const PUBLIC_MEMORY_PATH = "/api/memory"
/** A batch of facts is larger than a generic JSON envelope. */
export const MEMORY_BODY_MAX_BYTES = 1024 * 1024
export const MEMORY_OP_LIMIT = 60
export const MEMORY_OP_WINDOW_MS = 60_000
/** Cap on prune-preview candidates returned to the owner surface. */
export const PRUNE_PREVIEW_LIMIT = 200

type MemoryStore = ReturnType<typeof createMemoryStore>
export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

const UNAVAILABLE_MESSAGE = "Memory storage is not configured"
const INVALID_BODY_MESSAGE = "body must be a JSON object"
const OP_NAMES = new Set(["index", "find", "get", "write", "update", "delete", "prune", "stats"])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
export function ok<T>(value: T): Checked<T> { return { ok: true, value } }
export function fail<T>(error: string): Checked<T> { return { ok: false, error } }

/** Constant-time bearer check; the hash hides the length as well. */
export function bearerMatches(header: string | undefined, expected: string): boolean {
  if (!header) return false
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header)
  const provided = match?.[1]
  if (!provided) return false
  const left = createHash("sha256").update(provided).digest()
  const right = createHash("sha256").update(expected).digest()
  return timingSafeEqual(left, right)
}

function hasJsonContentType(header: string | undefined): boolean {
  const type = header ?? ""
  return type.split(";")[0]?.trim().toLowerCase() === "application/json"
}

// Field checks keep the route dependency-free; the contracts' schemas still
// validate every write/update entry before it reaches the store.
export function checkString(
  body: Record<string, unknown>, key: string, max: number, required: boolean,
): string | undefined {
  const raw = body[key]
  if (raw === undefined) return required ? `${key} is required` : undefined
  return typeof raw === "string" && raw.length > 0 && raw.length <= max
    ? undefined : `${key} must be a string`
}
export function checkStrings(
  body: Record<string, unknown>, key: string, max: number, required: boolean,
): string | undefined {
  const raw = body[key]
  if (raw === undefined) return required ? `${key} is required` : undefined
  return Array.isArray(raw) && raw.length <= max && (!required || raw.length > 0)
    && raw.every((item) => typeof item === "string" && item.length > 0)
    ? undefined : `${key} must be an array of strings`
}
export function checkInt(
  body: Record<string, unknown>, key: string, min: number, max: number, required: boolean,
): string | undefined {
  const raw = body[key]
  if (raw === undefined) return required ? `${key} is required` : undefined
  return typeof raw === "number" && Number.isInteger(raw) && raw >= min && raw <= max
    ? undefined : `${key} must be an integer between ${min} and ${max}`
}
export function checkBool(
  body: Record<string, unknown>, key: string, required: boolean,
): string | undefined {
  const raw = body[key]
  if (raw === undefined) return required ? `${key} is required` : undefined
  return typeof raw === "boolean" ? undefined : `${key} must be a boolean`
}
export function checkEnum(
  body: Record<string, unknown>, key: string, values: readonly string[],
): string | undefined {
  const raw = body[key]
  return raw === undefined || (typeof raw === "string" && values.includes(raw))
    ? undefined : `${key} must be one of ${values.join(", ")}`
}

/** Validates one internal operation. Batches are validated entry by entry. */
function validateOp(body: unknown): Checked<MemoryOp> {
  if (!isRecord(body)) return fail(INVALID_BODY_MESSAGE)
  const name = body.op
  if (typeof name !== "string" || !OP_NAMES.has(name)) return fail("unknown op")
  let error: string | undefined
  switch (name) {
    case "index":
    case "stats":
      break
    case "find":
      error = checkStrings(body, "queries", 50, true) ?? checkStrings(body, "tags", 50, false)
        ?? checkString(body, "since", 40, false) ?? checkInt(body, "limit", 1, 200, false)
      break
    case "get":
      error = checkStrings(body, "ids", 200, true) ?? checkStrings(body, "fields", 30, false)
      break
    case "write":
    case "update": {
      const key = name === "write" ? "inputs" : "updates"
      error = checkString(body, "actor", 120, true)
      const entries = body[key]
      if (!error && (!Array.isArray(entries) || entries.length < 1 || entries.length > 100)) {
        error = `${key} must be a non-empty array of at most 100 entries`
      }
      if (!error) {
        for (const entry of entries as unknown[]) {
          const parsed = name === "write"
            ? memoryWriteInputSchema.safeParse(entry)
            : memoryUpdateInputSchema.safeParse(entry)
          if (!parsed.success) { error = invalidMessage(parsed.error); break }
        }
      }
      break
    }
    case "delete":
      error = checkStrings(body, "ids", 200, true) ?? checkString(body, "reason", 500, true)
        ?? checkString(body, "actor", 120, true)
      break
    case "prune":
      error = checkBool(body, "dryRun", true) ?? checkInt(body, "maxAgeDays", 1, 36500, false)
        ?? checkBool(body, "superseded", false)
        ?? checkInt(body, "maxBytes", 1, 1024 * 1024 * 1024, false)
        ?? checkString(body, "actor", 120, true)
      break
  }
  return error ? fail(error) : ok(body as unknown as MemoryOp)
}

const MUTATING_OPS = new Set<MemoryOp["op"]>(["write", "update", "delete", "prune"])

/**
 * Ids the agent may touch while the owner's shared-memory switch is off
 * (#74). `get` already applies the same exposure rule, so shared and unknown
 * legacy ids are simply absent from the answer.
 */
function ownIds(store: MemoryStore, ids: string[]): Set<string> {
  return new Set(store.get(ids).map((fact) => fact.id))
}

/** Refuses an agent op on any id that is not an own note while sharing is off. */
function requireOwnIds(store: MemoryStore, ids: string[], op: string): void {
  if (store.settings().sharedMemory) return
  const allowed = ownIds(store, ids)
  if (ids.some((id) => !allowed.has(id))) {
    // Same wording for a shared row and a missing one: no existence oracle.
    throw new Error(`memory ${op} rejected: fact is not available`)
  }
}

/** Maps one validated op onto one synchronous store call. */
function dispatch(store: MemoryStore, op: MemoryOp): MemoryOpResult {
  switch (op.op) {
    case "index": {
      // A read op computes the push layer without rewriting `INDEX.md`; every
      // mutation already refreshed the stored copy.
      const result = store.renderIndex()
      return { ok: true, index: result.index, entries: result.entries, dropped: result.dropped }
    }
    case "find":
      return { ok: true, rows: store.find(op) }
    case "get":
      return { ok: true, facts: store.get(op.ids, op.fields) }
    // The internal path is the memory MCP tool of the always-on agent: its
    // writes are the agent's own notes. Scope is fixed here from the trusted
    // caller, never read from the op body (#101).
    case "write":
      return { ok: true, ids: store.write(op.inputs, op.actor, "own").map((fact) => fact.id) }
    case "update":
      requireOwnIds(store, op.updates.map((entry) => entry.id), "update")
      return { ok: true, facts: store.update(op.updates, op.actor, "own") }
    case "delete":
      requireOwnIds(store, op.ids, "delete")
      store.remove({ ids: op.ids, reason: op.reason }, op.actor)
      return { ok: true, ids: op.ids }
    case "prune": {
      const sharing = store.settings().sharedMemory
      // Applying a prune while sharing is off would act on rows the agent may
      // not even see; dry-run stays available over own notes only.
      if (!sharing && !op.dryRun) throw new Error("memory prune rejected: shared memory is off")
      const result = store.prune(op, op.actor)
      if (sharing) return { ok: true, candidates: result.candidates, removed: result.removed }
      const allowed = ownIds(store, result.candidates.map((row) => row.id))
      return { ok: true, candidates: result.candidates.filter((row) => allowed.has(row.id)) }
    }
    case "stats":
      return { ok: true, stats: store.stats() }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Memory operation failed"
}

export interface MemoryInternalRouteDeps {
  config: EnvConfig
  store: MemoryStore
  /** Optional, used only when no shared invalidator was supplied. */
  backends?: unknown
  /** Shared with the public routes; owns the active-session set. */
  invalidator?: MemoryInvalidator
  /** Injected throttle clock; tests advance it. */
  now?: () => number
  /** Account lookup for an asserted principal; the app always passes it. */
  accounts?: PrincipalAccounts
  /** Injected clock for the principal's timestamp window. */
  principalNow?: () => number
}

/**
 * `POST /internal/memory`. The token is the whole authentication: this path is
 * not under `/api/*`, so the session guards never run. Authentication comes
 * before the budget, exactly as on the artifact write path.
 */
export function registerMemoryInternalRoute(
  app: Hono<AppEnv>, deps: MemoryInternalRouteDeps,
): void {
  const { config, store } = deps
  const token = config.MEMORY_INTERNAL_TOKEN
  const invalidator = deps.invalidator ?? createMemoryInvalidator(deps.backends, store)
  const throttle = new FixedWindowThrottle({
    limit: MEMORY_OP_LIMIT, windowMs: MEMORY_OP_WINDOW_MS, now: deps.now,
  })

  app.post(INTERNAL_MEMORY_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    if (token.length === 0) {
      return jsonError(c, 503, "memory_unavailable", UNAVAILABLE_MESSAGE)
    }
    if (!bearerMatches(c.req.header("authorization"), token)) {
      return jsonError(c, 401, "unauthorized", "Authentication required")
    }
    // The sidecar re-signs the Hans-verified user; a bare header is never
    // trusted. Missing is allowed only outside header-SSO (single owner).
    const decision = readInternalPrincipal((name) => c.req.header(name), {
      config,
      token,
      scope: INTERNAL_PRINCIPAL_SCOPES.memory,
      accounts: deps.accounts,
      now: deps.principalNow,
    })
    if (!decision.ok) return jsonError(c, decision.status, decision.code, decision.message)
    if (!hasJsonContentType(c.req.header("content-type"))) {
      return jsonError(c, 415, "unsupported_media_type", "Content-Type must be application/json")
    }
    const address = clientAddress(c, config.TRUST_PROXY)
    const status = throttle.check(address)
    if (status.limited) {
      c.header("Retry-After", String(status.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many memory operations")
    }
    const body = await readJson(c, MEMORY_BODY_MAX_BYTES)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c, MEMORY_BODY_MAX_BYTES)
    if (body === INVALID_JSON) return jsonError(c, 400, "memory_invalid", INVALID_BODY_MESSAGE)
    const checked = validateOp(body)
    if (!checked.ok) return jsonError(c, 400, "memory_invalid", checked.error)
    let result: MemoryOpResult
    try {
      // The owned store proxy resolves the principal of this context, so the
      // operation lands in that account's directory, never the owner's.
      result = runAsPrincipal(decision.principal, () => dispatch(store, checked.value))
    } catch (error) {
      if (error instanceof MemoryStoreFullError) {
        return jsonError(c, 507, MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE)
      }
      return c.json({ ok: false, error: errorMessage(error) } satisfies MemoryOpResult, 400)
    }
    throttle.record(address)
    // Same context: the invalidator renders the principal's index, not the
    // owner's, before re-putting it into that principal's sessions.
    if (MUTATING_OPS.has(checked.value.op)) {
      await runAsPrincipal(decision.principal, () => invalidator.invalidate())
    }
    return c.json(result)
  })
}
