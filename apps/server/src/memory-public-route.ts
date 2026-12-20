import type { Context, Hono } from "hono"
import {
  MEMORY_ARCHIVE_SEARCH_MAX_LIMIT, MEMORY_ARCHIVE_SEARCH_MAX_OFFSET,
  MEMORY_KINDS, MEMORY_REASON_MAX_CHARS, MEMORY_SCOPES, MEMORY_STATUS, MEMORY_TRUST,
  memorySettingsUpdateSchema, memoryUpdateInputSchema,
} from "@openchat/contracts"
import type {
  MemoryArchiveQuery, MemoryAuditEntry, MemoryFact, MemoryUpdateInput,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE, INVALID_JSON, invalidMessage, jsonError, payloadTooLarge, readJson,
} from "./http"
import { MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE, MemoryStoreFullError } from "./memory-files"
import type { MemoryInvalidator } from "./memory-instructions"
import {
  redactAuditForExport, redactFactForExport, redactIndexForExport,
} from "./memory-model"
import {
  checkBool, checkEnum, checkInt, checkString, checkStrings, fail, isRecord, ok,
  MEMORY_BODY_MAX_BYTES, PRUNE_PREVIEW_LIMIT, PUBLIC_MEMORY_PATH,
} from "./memory-route"
import type { Checked } from "./memory-route"
import type { createMemoryStore } from "./memory-store"

type MemoryStore = ReturnType<typeof createMemoryStore>
const INVALID_BODY_MESSAGE = "body must be a JSON object"

const PATCH_FIELDS = ["text", "topic", "tags", "kind", "trust", "status", "confirm", "reason"]
const ARCHIVE_QUERY_KEYS = new Set([
  "search", "kind", "trust", "status", "topicTag", "scope", "limit", "offset",
])
const ARCHIVE_STATUS = [...MEMORY_STATUS, "expired"] as const

/** Parses and bounds the public full-store archive search query (#102). */
function parseArchiveQuery(url: string): Checked<MemoryArchiveQuery> {
  const params = new URL(url).searchParams
  for (const key of params.keys()) {
    if (!ARCHIVE_QUERY_KEYS.has(key)) return fail(`unknown query parameter: ${key}`)
  }
  const text = (key: string, max: number): Checked<string | undefined> => {
    const value = params.get(key)
    if (value === null || value === "") return ok(undefined)
    return value.length <= max ? ok(value) : fail(`${key} is too long`)
  }
  const search = text("search", 200)
  if (!search.ok) return search
  const topicTag = text("topicTag", 200)
  if (!topicTag.ok) return topicTag
  const sorted = (key: "kind" | "trust" | "status" | "scope", values: readonly string[]) => {
    const value = params.get(key)
    if (value === null || value === "") return ok(undefined)
    return values.includes(value) ? ok(value) : fail(`${key} is invalid`)
  }
  const kind = sorted("kind", MEMORY_KINDS)
  if (!kind.ok) return kind
  const trust = sorted("trust", MEMORY_TRUST)
  if (!trust.ok) return trust
  const status = sorted("status", ARCHIVE_STATUS)
  if (!status.ok) return status
  const scope = sorted("scope", MEMORY_SCOPES)
  if (!scope.ok) return scope
  const integer = (key: "limit" | "offset", min: number, max: number) => {
    const value = params.get(key)
    if (value === null || value === "") return ok(undefined)
    if (!/^\d+$/.test(value)) return fail(`${key} must be an integer between ${min} and ${max}`)
    const parsed = Number(value)
    return Number.isInteger(parsed) && parsed >= min && parsed <= max
      ? ok(parsed) : fail(`${key} must be an integer between ${min} and ${max}`)
  }
  const limit = integer("limit", 1, MEMORY_ARCHIVE_SEARCH_MAX_LIMIT)
  if (!limit.ok) return limit
  const offset = integer("offset", 0, MEMORY_ARCHIVE_SEARCH_MAX_OFFSET)
  if (!offset.ok) return offset
  return ok({
    ...(search.value !== undefined ? { search: search.value } : {}),
    ...(kind.value !== undefined ? { kind: kind.value as MemoryArchiveQuery["kind"] } : {}),
    ...(trust.value !== undefined ? { trust: trust.value as MemoryArchiveQuery["trust"] } : {}),
    ...(status.value !== undefined ? { status: status.value as MemoryArchiveQuery["status"] } : {}),
    ...(topicTag.value !== undefined ? { topicTag: topicTag.value } : {}),
    ...(scope.value !== undefined ? { scope: scope.value as MemoryArchiveQuery["scope"] } : {}),
    ...(limit.value !== undefined ? { limit: limit.value } : {}),
    ...(offset.value !== undefined ? { offset: offset.value } : {}),
  } as MemoryArchiveQuery)
}

/** Validates an owner edit; `kind` is accepted for forward compatibility. */
function validatePatch(body: unknown): Checked<Record<string, unknown>> {
  if (!isRecord(body)) return fail(INVALID_BODY_MESSAGE)
  for (const key of Object.keys(body)) {
    if (!PATCH_FIELDS.includes(key)) return fail(`unknown field: ${key}`)
  }
  const error = checkString(body, "text", 8192, false) ?? checkString(body, "topic", 200, false)
    ?? checkStrings(body, "tags", 50, false) ?? checkEnum(body, "kind", MEMORY_KINDS)
    ?? checkEnum(body, "trust", MEMORY_TRUST) ?? checkEnum(body, "status", MEMORY_STATUS)
    ?? checkString(body, "reason", MEMORY_REASON_MAX_CHARS, false) ?? checkBool(body, "confirm", false)
  if (error) return fail(error)
  const parsed = memoryUpdateInputSchema.safeParse({ id: "validate", ...body })
  if (!parsed.success) return fail(invalidMessage(parsed.error))
  return ok(body)
}

export interface MemoryPublicRouteDeps {
  config: EnvConfig
  store: MemoryStore
  backends: unknown
  invalidator: MemoryInvalidator
}

/**
 * Owner override routes. The `/api/*` auth middleware runs before them, so an
 * anonymous request is a 401 without any check here. Every write re-uses the
 * same invalidator as the internal path.
 */
export function registerMemoryRoutes(
  app: Hono<AppEnv>, deps: MemoryPublicRouteDeps,
): void {
  const { store, invalidator } = deps
  // Provenance stays readable: the account email in session mode, the env
  // user in Basic mode. The opaque account id never reaches the /memory view.
  const actor = (c: Context<AppEnv>): string =>
    c.get("account")?.email || c.get("user") || "owner"

  app.get(PUBLIC_MEMORY_PATH, (c) => {
    const facts: MemoryFact[] = store.facts()
    const audit: MemoryAuditEntry[] = store.audit()
    // Read path: render the stored push layer. Regenerating here would write
    // `INDEX.md` on every page load; mutations keep it current.
    return c.json({ facts, audit, index: store.readIndex() })
  })
  // Owner memory switches (#74). The shared-memory master switch is stored
  // beside the fact store and never rewrites facts; changing it re-renders the
  // push layer and re-puts the gated index into the active sessions.
  app.get(`${PUBLIC_MEMORY_PATH}/settings`, (c) => c.json(store.settings()))
  app.put(`${PUBLIC_MEMORY_PATH}/settings`, async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = memorySettingsUpdateSchema.safeParse(body)
    if (!parsed.success) return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    const next = store.updateSettings(parsed.data)
    store.index()
    await invalidator.invalidate()
    return c.json(next)
  })
  // Full-store archive search (#102): scans every stored row (not just the
  // newest-20,000 loaded window), status-spanning and read-only. Static path
  // registered before any `/:id` route. Results are bounded; `total` and
  // `truncated` describe matches outside the returned page and
  // `scanTruncated` flags a legacy file above the scan byte ceiling.
  app.get(`${PUBLIC_MEMORY_PATH}/search`, (c) => {
    const checked = parseArchiveQuery(c.req.url)
    if (!checked.ok) return jsonError(c, 400, "invalid_request", checked.error)
    return c.json(store.archiveSearch(checked.value, Date.now()))
  })

  // Registered before `/:id` so "export" cannot be read as a fact id.
  // The export is windowed like every other read — the loaded current rows
  // (newest 20,000 via `store.facts()`, superseded and deleted included)
  // plus the 200-line audit tail and the stored index — and every exported
  // string passes the broadened export-time detection in `memory-model`
  // (which is deliberately wider than the write boundary's filter):
  // secret-shaped text in a planted or legacy row is redacted, never
  // dropped, and fact checksums are recomputed over the redacted rows.
  app.get(`${PUBLIC_MEMORY_PATH}/export`, (c) => {
    const payload = {
      facts: store.facts().map(redactFactForExport),
      audit: store.audit().map(redactAuditForExport),
      index: redactIndexForExport(store.readIndex()),
      exportedAt: new Date().toISOString(),
    }
    c.header("Content-Type", "application/json; charset=utf-8")
    c.header("Content-Disposition", 'attachment; filename="openchat-memory.json"')
    c.header("X-Content-Type-Options", "nosniff")
    return c.body(JSON.stringify(payload, null, 2))
  })

  // Dry-run prune preview (#74): the owner can see the ranked candidates
  // with their reasons, but pruning itself stays agent-invoked through the
  // internal op. `dryRun` is fixed server-side; this route applies nothing
  // and writes nothing itself (the shared store read may still log its
  // pre-existing corrupt-line audit notice, exactly like every other read).
  // The candidate list is capped so a huge store cannot produce an unbounded
  // response; `candidatesTotal`/`truncated` carry the full count.
  app.post(`${PUBLIC_MEMORY_PATH}/prune-preview`, async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const record = body ?? {}
    if (!isRecord(record)) return jsonError(c, 400, "invalid_request", INVALID_BODY_MESSAGE)
    for (const key of Object.keys(record)) {
      if (key !== "superseded" && key !== "maxAgeDays") {
        return jsonError(c, 400, "invalid_request", `unknown field: ${key}`)
      }
    }
    const error = checkBool(record, "superseded", false)
      ?? checkInt(record, "maxAgeDays", 1, 36500, false)
    if (error) return jsonError(c, 400, "invalid_request", error)
    const { candidates } = store.prune(
      {
        dryRun: true,
        superseded: record.superseded === true,
        ...(typeof record.maxAgeDays === "number" ? { maxAgeDays: record.maxAgeDays } : {}),
      },
      actor(c),
    )
    return c.json({
      candidates: candidates.slice(0, PRUNE_PREVIEW_LIMIT),
      candidatesTotal: candidates.length,
      truncated: candidates.length > PRUNE_PREVIEW_LIMIT,
    })
  })

  // Owner-confirmed prune apply path (#102). Dry-run stays fixed off here and
  // cannot be overridden by the body; `confirm: true` is mandatory so an
  // accidental empty POST cannot delete anything. Options match the internal
  // prune op; the public confirmation stamps the signed-in user as actor,
  // invalidates the injected index, and returns only the removed ids.
  app.post(`${PUBLIC_MEMORY_PATH}/prune`, async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    if (!isRecord(body)) return jsonError(c, 400, "invalid_request", INVALID_BODY_MESSAGE)
    for (const key of Object.keys(body)) {
      if (!["confirm", "maxAgeDays", "superseded", "maxBytes"].includes(key)) {
        return jsonError(c, 400, "invalid_request", `unknown field: ${key}`)
      }
    }
    const error = checkBool(body, "confirm", true)
      ?? checkInt(body, "maxAgeDays", 1, 36500, false)
      ?? checkBool(body, "superseded", false)
      ?? checkInt(body, "maxBytes", 1, deps.config.MEMORY_MAX_FACTS_BYTES, false)
    if (error) return jsonError(c, 400, "invalid_request", error)
    if (body.confirm !== true) {
      return jsonError(c, 400, "invalid_request", "confirm must be true to apply a prune")
    }
    let removed: string[]
    try {
      removed = store.prune({
        dryRun: false,
        superseded: body.superseded === true,
        ...(typeof body.maxAgeDays === "number" ? { maxAgeDays: body.maxAgeDays } : {}),
        ...(typeof body.maxBytes === "number" ? { maxBytes: body.maxBytes } : {}),
      }, actor(c)).removed
    } catch (storeError) {
      if (storeError instanceof MemoryStoreFullError) {
        return jsonError(c, 507, MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE)
      }
      throw storeError
    }
    await invalidator.invalidate()
    return c.json({ ok: true, removed })
  })

  app.patch(`${PUBLIC_MEMORY_PATH}/:id`, async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const checked = validatePatch(body ?? {})
    if (!checked.ok) return jsonError(c, 400, "invalid_request", checked.error)
    const update = { id: c.req.param("id"), ...checked.value } as unknown as MemoryUpdateInput
    let updated: MemoryFact[]
    try {
      // Owner-facing writes are shared memory. `scope` is not a PATCH field
      // and is stamped here from the trusted route, not from the body (#101).
      updated = store.update([update], actor(c), "shared")
    } catch (error) {
      if (error instanceof MemoryStoreFullError) return jsonError(c, 507, MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE)
      if (error instanceof Error && error.message.startsWith("memory update rejected:")) {
        return jsonError(c, 400, "invalid_request", error.message)
      }
      throw error
    }
    await invalidator.invalidate()
    const fact = updated[0]
    if (!fact) return jsonError(c, 404, "not_found", "Memory fact not found")
    return c.json(fact)
  })

  app.delete(`${PUBLIC_MEMORY_PATH}/:id`, async (c) => {
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const error = isRecord(body) ? checkString(body, "reason", 500, true) : INVALID_BODY_MESSAGE
    if (error) return jsonError(c, 400, "invalid_request", error)
    try {
      store.remove({ ids: [c.req.param("id")], reason: (body as { reason: string }).reason }, actor(c))
    } catch (storeError) {
      if (storeError instanceof MemoryStoreFullError) {
        return jsonError(c, 507, MEMORY_STORE_FULL, MEMORY_STORE_FULL_MESSAGE)
      }
      throw storeError
    }
    await invalidator.invalidate()
    return c.json({ ok: true })
  })
}
