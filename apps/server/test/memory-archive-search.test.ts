import { mkdtemp, rm } from "node:fs/promises"
import {
  appendFileSync, closeSync, ftruncateSync, openSync, statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Hono } from "hono"
import { afterEach, describe, expect, it } from "vitest"
import type { MemoryArchiveResult, MemoryOp, MemoryOpResult } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"
import { INTERNAL_MEMORY_PATH } from "../src/memory-route"
import { createMemoryStore } from "../src/memory-store"

/**
 * Follow-up #102: full-store archive search beyond the newest-20,000 read
 * window plus query bounds on the public owner route.
 */
const TOKEN = "test-memory-internal-token-0123456789"
const dirs: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-memory-search-"))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function serverFor(dir: string): TestServer {
  return makeServer({ env: { MEMORY_DATA_DIR: dir, MEMORY_INTERNAL_TOKEN: TOKEN } })
}

async function post(server: { app: Hono<AppEnv> }, body: unknown): Promise<Response> {
  return server.app.request(INTERNAL_MEMORY_PATH, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  })
}

async function seed(
  server: { app: Hono<AppEnv> }, text: string, extra: Record<string, unknown> = {},
  actor = "agent",
): Promise<string> {
  const response = await post(server, {
    op: "write",
    inputs: [{
      kind: "preference", text, topic: "drinks", trust: "explicit", ...extra,
    }],
    actor,
  } satisfies MemoryOp)
  expect(response.status).toBe(200)
  return (await json<MemoryOpResult>(response)).ids?.[0] ?? ""
}

async function search(
  server: TestServer, cookie: string, query: string,
): Promise<Response> {
  return server.app.request(`/api/memory/search${query}`, { headers: { cookie } })
}

describe("memory archive search (#102)", () => {
  it("scans beyond the newest loaded window with last-row-wins and newest-first order", async () => {
    const dir = await tempDir()
    let clock = Date.parse("2026-01-01T00:00:00.000Z")
    const store = createMemoryStore({
      dir, maxFacts: 2, now: () => new Date((clock += 60_000)),
    })
    const first = store.write([{
      kind: "preference", text: "Oldest searchable fact", topic: "old", trust: "explicit",
    }], "agent")[0]!
    const second = store.write([{
      kind: "preference", text: "Second fact", topic: "mid", trust: "explicit",
    }], "agent")[0]!
    const third = store.write([{
      kind: "preference", text: "Third fact", topic: "new", trust: "explicit",
    }], "agent")[0]!
    // The ordinary read window keeps only the newest two rows.
    expect(store.facts().map((fact) => fact.id)).toEqual([second.id, third.id])
    const hit = store.archiveSearch({ search: "oldest searchable" }, clock)
    expect(hit.facts.map((fact) => fact.id)).toEqual([first.id])
    expect(hit.total).toBe(1)
    expect(hit.truncated).toBe(false)
    expect(hit.scanTruncated).toBe(false)
    // No filtering returns every current row newest-first, deterministic by id.
    const all = store.archiveSearch({}, clock)
    expect(all.total).toBe(3)
    expect(all.facts.map((fact) => fact.id)).toEqual([third.id, second.id, first.id])
    // The oldest row is found by the full scan even though the ordinary read
    // window does not contain it (updates below use a row inside that window).
    const oldest = store.archiveSearch({ search: "Oldest searchable" }, clock)
    expect(oldest.facts.map((fact) => [fact.id, fact.status])).toEqual([[first.id, "active"]])
    expect(oldest.total).toBe(1)
    // Last row per id wins: a confirm-only rewrite stays a single archive row.
    const confirmed = store.update([{ id: third.id, confirm: true }], "owner")[0]!
    expect(confirmed.id).toBe(third.id)
    expect(confirmed.actor).toBe("owner")
    const thirdRows = store.archiveSearch({ search: third.id }, clock)
    expect(thirdRows.facts).toHaveLength(1)
    expect(thirdRows.facts[0]).toMatchObject({ id: third.id, status: "active", actor: "owner" })
    expect(store.archiveSearch({ search: second.id }, clock).facts[0]?.id).toBe(second.id)
  })

  it("filters by effective status, kind, trust, topic/tag and search terms", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    const active = await seed(server, "Prefers green tea", {
      kind: "preference", topic: "drinks", tags: ["tea", "morning"], trust: "explicit",
    })
    const expired = await seed(server, "Went jogging", {
      kind: "episode", topic: "fitness", tags: ["run"], trust: "observed",
      expiresAt: "2020-01-01T00:00:00.000Z",
    })
    const old = await seed(server, "Old coffee habit", {
      kind: "preference", topic: "drinks", tags: ["coffee"], trust: "explicit",
    })
    const replaced = (await json<MemoryOpResult>(await post(server, {
      op: "update", updates: [{ id: old, text: "New coffee habit" }], actor: "owner",
    } satisfies MemoryOp))).facts?.[0]?.id ?? ""
    const deleted = await seed(server, "Delete me note", {
      kind: "snippet", topic: "misc", tags: ["tmp"],
    })
    await post(server, {
      op: "delete", ids: [deleted], reason: "owner cleanup", actor: "owner",
    } satisfies MemoryOp)
    const cookie = await login(server)

    const missing = await json<MemoryArchiveResult>(
      await search(server, cookie, "?search=green"),
    )
    expect(missing.facts.map((fact) => fact.id)).toEqual([active])
    expect(missing.total).toBe(1)

    expect((await json<MemoryArchiveResult>(
      await search(server, cookie, "?status=expired"),
    )).facts.map((fact) => fact.id)).toEqual([expired])
    expect((await json<MemoryArchiveResult>(
      await search(server, cookie, "?status=superseded"),
    )).facts.map((fact) => fact.id)).toEqual([old])
    expect((await json<MemoryArchiveResult>(
      await search(server, cookie, "?status=deleted"),
    )).facts.map((fact) => fact.id)).toEqual([deleted])
    // Active: the fresh green-tea fact plus the replacement row from the edit.
    expect((await json<MemoryArchiveResult>(
      await search(server, cookie, "?status=active"),
    )).total).toBe(2)

    const byKindTrust = await json<MemoryArchiveResult>(
      await search(server, cookie, "?kind=episode&trust=observed"),
    )
    expect(byKindTrust.facts.map((fact) => fact.id)).toEqual([expired])
    const byTag = await json<MemoryArchiveResult>(
      await search(server, cookie, "?topicTag=COFFEE"),
    )
    // The replacement inherits the superseded row's tags; both archive rows match.
    expect(new Set(byTag.facts.map((fact) => fact.id))).toEqual(new Set([old, replaced]))
    const byTopic = await json<MemoryArchiveResult>(
      await search(server, cookie, "?topicTag=drinks"),
    )
    expect(byTopic.total).toBe(3)
    const byText = await json<MemoryArchiveResult>(
      await search(server, cookie, "?search=DELETE%20ME"),
    )
    expect(byText.facts.map((fact) => fact.id)).toEqual([deleted])
  })

  it("pages results with limit/offset and rejects unknown or invalid query values", async () => {
    const dir = await tempDir()
    const server = serverFor(dir)
    for (const text of ["One search row", "Two search row", "Three search row"]) {
      await seed(server, text)
    }
    const cookie = await login(server)
    const page = await json<MemoryArchiveResult>(
      await search(server, cookie, "?search=search%20row&limit=2&offset=1"),
    )
    expect(page.total).toBe(3)
    expect(page.limit).toBe(2)
    expect(page.offset).toBe(1)
    expect(page.facts).toHaveLength(2)
    expect(page.truncated).toBe(false)
    const first = await json<MemoryArchiveResult>(
      await search(server, cookie, "?search=search%20row&limit=1"),
    )
    expect(first.facts).toHaveLength(1)
    expect(first.truncated).toBe(true)
    for (const query of [
      "?unknown=1", "?kind=bogus", "?trust=bogus", "?status=bogus",
      "?limit=0", "?limit=201", "?limit=1.5", "?offset=-1", "?offset=100001",
      `?search=${"x".repeat(201)}`,
    ]) {
      const response = await search(server, cookie, query)
      expect(response.status, query).toBe(400)
      expect(await json(response), query).toMatchObject({ error: { code: "invalid_request" } })
    }
    const anonymous = await server.app.request("/api/memory/search?search=one")
    expect(anonymous.status).toBe(401)
  })

  it("flags a legacy file above the full-scan byte ceiling and logs one notice", async () => {
    const dir = await tempDir()
    const store = createMemoryStore({ dir })
    // A sparse file just over the 16 MiB scan ceiling: no valid rows, honest flag.
    const path = join(dir, "facts.jsonl")
    appendFileSync(path, "")
    const fd = openSync(path, "r+")
    ftruncateSync(fd, 16 * 1024 * 1024 + 1)
    closeSync(fd)
    const result = store.archiveSearch({ search: "anything" }, Date.now())
    expect(result.facts).toEqual([])
    expect(result.scanTruncated).toBe(true)
    expect(result.truncated).toBe(false)
    expect(statSync(path).size).toBeGreaterThan(16 * 1024 * 1024)
    // Second scan reports the flag again without appending a duplicate audit row.
    const auditCount = store.audit().length
    store.archiveSearch({}, Date.now())
    expect(store.audit().length).toBe(auditCount)
  })
})
