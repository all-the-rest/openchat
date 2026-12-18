import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Companion, Schedule } from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createCompanionStore } from "../src/companion-store"
import type { CompanionStore } from "../src/companion-store"
import { json, login, makeServer } from "./helpers"
import type { TestServer } from "./helpers"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

interface Fixture extends TestServer {
  store: CompanionStore
  cookie: string
}

async function fixture(options: { user?: string; maxPerUser?: number } = {}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-companion-routes-"))
  dirs.push(dir)
  const store = createCompanionStore({ dir, maxPerUser: options.maxPerUser })
  const server = makeServer({
    env: options.user ? { OPENCHAT_USER: options.user } : {},
    companionStore: store,
  })
  const cookie = await login(server)
  return { ...server, store, cookie }
}

function auth(cookie: string): Record<string, string> {
  return { cookie, "content-type": "application/json" }
}

function post(server: Fixture, path: string, body?: unknown, cookie = server.cookie) {
  return server.app.request(path, {
    method: "POST",
    headers: auth(cookie),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function create(server: Fixture, displayName = "Kai"): Promise<Companion> {
  const response = await post(server, "/api/companions", { displayName })
  expect(response.status).toBe(201)
  return json<Companion>(response)
}

function schedule(id: string, status: Schedule["status"]): Schedule {
  return { id, sessionID: "s-1", title: id, prompt: "Run it", status, runCount: 0, created: 0, updated: 0 }
}

describe("companion routes", () => {
  it("requires authentication on every route", async () => {
    const server = await fixture()
    const id = (await create(server)).id
    const paths = [
      "/api/companions", `/api/companions/${id}`,
    ]
    for (const path of paths) {
      expect((await server.app.request(path, { headers: { "content-type": "application/json" } })).status).toBe(401)
    }
    for (const method of ["POST"]) {
      expect((await server.app.request("/api/companions", {
        method, headers: { "content-type": "application/json" }, body: "{}",
      })).status).toBe(401)
    }
    for (const path of [
      `/api/companions/${id}`,
      `/api/companions/${id}/pause`,
      `/api/companions/${id}/resume`,
      `/api/companions/${id}/freeze`,
      `/api/companions/${id}/unfreeze`,
    ]) {
      const method = path.endsWith("unfreeze") || path.includes("/pause") || path.includes("/resume") || path.includes("/freeze")
        ? "POST"
        : "PATCH"
      expect((await server.app.request(path, {
        method, headers: { "content-type": "application/json" }, body: "{}",
      })).status).toBe(401)
    }
    expect((await server.app.request(`/api/companions/${id}`, {
      method: "DELETE", headers: { "content-type": "application/json" },
    })).status).toBe(401)
  })

  it("creates one long-lived session with the default agent and stores its id", async () => {
    const server = await fixture()
    const created = vi.spyOn(server.backend, "createSession")
    const response = await post(server, "/api/companions", {
      displayName: "Kai", petID: "cat-1", systemPrompt: "Keep notes.",
    })
    expect(response.status).toBe(201)
    const record = await json<Companion>(response)
    expect(record).toMatchObject({
      agentID: "general", sessionID: expect.any(String), displayName: "Kai",
      petID: "cat-1", systemPrompt: "Keep notes.",
    })
    expect(created).toHaveBeenCalledWith({
      title: "Kai", directory: server.config.WORKSPACE_DIR, agent: "general",
    })
    expect(server.store.get(server.principal, record.id)).toEqual(record)
    const listed = await json<{ companions: Companion[] }>(
      await server.app.request("/api/companions", { headers: auth(server.cookie) }),
    )
    expect(listed.companions).toEqual([record])
    expect(await json<Companion>(
      await server.app.request(`/api/companions/${record.id}`, { headers: auth(server.cookie) }),
    )).toEqual(record)
  })

  it("honours an explicit agent and rejects invalid creates without a session", async () => {
    const server = await fixture()
    const created = vi.spyOn(server.backend, "createSession")
    expect(await json<Companion>(await post(server, "/api/companions", {
      displayName: "Builder", agentID: "build",
    }))).toMatchObject({ agentID: "build" })
    expect(created).toHaveBeenLastCalledWith({
      title: "Builder", directory: server.config.WORKSPACE_DIR, agent: "build",
    })
    for (const body of [
      {}, { displayName: "" }, { displayName: "x".repeat(81) },
      { displayName: "Kai", agentID: "" }, { displayName: "Kai", petID: "" },
      { displayName: "Kai", systemPrompt: "x".repeat(8001) },
      { displayName: "Kai", sessionID: "not-a-field" },
    ]) {
      const response = await post(server, "/api/companions", body)
      expect(response.status).toBe(400)
      expect((await json<{ error: { code: string } }>(response)).error.code).toBe("invalid_request")
    }
    expect(created).toHaveBeenCalledTimes(1)
  })

  it("rejects malformed JSON and an empty patch", async () => {
    const server = await fixture()
    const record = await create(server)
    const malformed = await server.app.request("/api/companions", {
      method: "POST", headers: auth(server.cookie), body: "not json",
    })
    expect(malformed.status).toBe(400)
    const patch = await server.app.request(`/api/companions/${record.id}`, {
      method: "PATCH", headers: auth(server.cookie), body: JSON.stringify({}),
    })
    expect(patch.status).toBe(400)
    expect(server.store.get(server.principal, record.id)).toEqual(record)
  })

  it("answers 409 and deletes the session when the per-user cap is reached", async () => {
    const server = await fixture({ maxPerUser: 1 })
    await create(server, "First")
    const deleted = vi.spyOn(server.backend, "deleteSession")
    const response = await post(server, "/api/companions", { displayName: "Second" })
    expect(response.status).toBe(409)
    expect(await json<{ error: { code: string } }>(response)).toMatchObject({
      error: { code: "companion_limit" },
    })
    expect(deleted).toHaveBeenCalledTimes(1)
    expect(server.store.list(server.principal)).toHaveLength(1)
  })

  it("answers 500 and deletes the session when the store write fails", async () => {
    const server = await fixture()
    vi.spyOn(server.store, "create").mockImplementation(() => {
      throw new Error("disk full")
    })
    const deleted = vi.spyOn(server.backend, "deleteSession")
    const response = await post(server, "/api/companions", { displayName: "Second" })
    expect(response.status).toBe(500)
    expect(deleted).toHaveBeenCalledTimes(1)
  })

  it("renames the session before updating the record, once per changed name", async () => {
    const server = await fixture()
    const record = await create(server)
    const renamed = vi.spyOn(server.backend, "renameSession")
    const response = await server.app.request(`/api/companions/${record.id}`, {
      method: "PATCH", headers: auth(server.cookie), body: JSON.stringify({ displayName: "New name" }),
    })
    expect(response.status).toBe(200)
    expect(renamed).toHaveBeenCalledWith(record.sessionID, "New name")
    expect(await json<Companion>(response)).toMatchObject({
      id: record.id, displayName: "New name", sessionID: record.sessionID,
    })
    await server.app.request(`/api/companions/${record.id}`, {
      method: "PATCH", headers: auth(server.cookie), body: JSON.stringify({ petID: "cat-2" }),
    })
    expect(renamed).toHaveBeenCalledTimes(1)
    expect(server.store.get(server.principal, record.id)).toMatchObject({ petID: "cat-2" })

    const nicknamed = await server.app.request(`/api/companions/${record.id}`, {
      method: "PATCH", headers: auth(server.cookie), body: JSON.stringify({ petNickname: "Mimi" }),
    })
    expect(nicknamed.status).toBe(200)
    expect(await json<Companion>(nicknamed)).toMatchObject({ petNickname: "Mimi" })
    await server.app.request(`/api/companions/${record.id}`, {
      method: "PATCH", headers: auth(server.cookie), body: JSON.stringify({ petNickname: "" }),
    })
    expect(server.store.get(server.principal, record.id)?.petNickname).toBe("")
  })

  it("deletes the session with the record and treats a missing session as success", async () => {
    const server = await fixture()
    const record = await create(server)
    const deleted = vi.spyOn(server.backend, "deleteSession")
    const response = await server.app.request(`/api/companions/${record.id}`, {
      method: "DELETE", headers: auth(server.cookie),
    })
    expect(response.status).toBe(200)
    expect(deleted).toHaveBeenCalledWith(record.sessionID)
    expect(server.store.get(server.principal, record.id)).toBeUndefined()

    const stale = await create(server, "Stale")
    deleted.mockRejectedValueOnce(new BackendError("not_found", "Session is gone"))
    expect((await server.app.request(`/api/companions/${stale.id}`, {
      method: "DELETE", headers: auth(server.cookie),
    })).status).toBe(200)
    expect(server.store.get(server.principal, stale.id)).toBeUndefined()

    const blocked = await create(server, "Blocked")
    deleted.mockRejectedValueOnce(new BackendError("unavailable", "Host is down"))
    expect((await server.app.request(`/api/companions/${blocked.id}`, {
      method: "DELETE", headers: auth(server.cookie),
    })).status).toBe(502)
    expect(server.store.get(server.principal, blocked.id)).toEqual(blocked)
  })

  it("pauses and resumes the long-lived session", async () => {
    const server = await fixture()
    const record = await create(server)
    const paused = vi.spyOn(server.backend, "pauseSession")
    const resumed = vi.spyOn(server.backend, "resumeSession")
    expect(await json<{ ok: boolean }>(await post(server, `/api/companions/${record.id}/pause`)))
      .toEqual({ ok: true })
    expect(paused).toHaveBeenCalledWith(record.sessionID)
    expect(await json<{ ok: boolean }>(await post(server, `/api/companions/${record.id}/resume`)))
      .toEqual({ ok: true })
    expect(resumed).toHaveBeenCalledWith(record.sessionID)
  })

  it("freezes active schedules and unfreezes only the recorded ids", async () => {
    const server = await fixture()
    const record = await create(server)
    const paused = vi.spyOn(server.backend, "pauseSession")
    vi.spyOn(server.backend, "listSchedules").mockResolvedValue([
      schedule("job-active", "active"),
      schedule("job-paused", "paused"),
      schedule("job-done", "done"),
    ])
    const pauseSchedule = vi.spyOn(server.backend, "pauseSchedule")
      .mockImplementation(async (id) => schedule(id, "paused"))
    const frozen = await json<Companion>(await post(server, `/api/companions/${record.id}/freeze`))
    expect(paused).toHaveBeenCalledWith(record.sessionID)
    expect(pauseSchedule.mock.calls.map(([id]) => id)).toEqual(["job-active"])
    expect(frozen.frozenScheduleIDs).toEqual(["job-active"])
    expect(server.store.get(server.principal, record.id)?.frozenScheduleIDs).toEqual(["job-active"])

    paused.mockClear()
    const resumed = vi.spyOn(server.backend, "resumeSession")
    const resumeSchedule = vi.spyOn(server.backend, "resumeSchedule")
      .mockImplementation(async (id) => {
        if (id === "job-gone") throw new BackendError("not_found", "Schedule is gone")
        return schedule(id, "active")
      })
    const thawed = await json<Companion>(await post(server, `/api/companions/${record.id}/unfreeze`))
    expect(resumeSchedule.mock.calls.map(([id]) => id)).toEqual(["job-active"])
    expect(resumed).toHaveBeenCalledWith(record.sessionID)
    expect(paused).not.toHaveBeenCalled()
    expect(thawed.frozenScheduleIDs).toEqual([])
    expect(server.store.get(server.principal, record.id)?.frozenScheduleIDs).toEqual([])
  })

  it("is idempotent across two freezes and records unique ids", async () => {
    const server = await fixture()
    const record = await create(server)
    let status: Schedule["status"] = "active"
    vi.spyOn(server.backend, "listSchedules").mockImplementation(async () => [
      schedule("job-1", status),
    ])
    const pauseSchedule = vi.spyOn(server.backend, "pauseSchedule").mockImplementation(
      async (id) => {
        status = "paused"
        return schedule(id, status)
      },
    )
    vi.spyOn(server.backend, "pauseSession")
    await post(server, `/api/companions/${record.id}/freeze`)
    const second = await json<Companion>(
      await post(server, `/api/companions/${record.id}/freeze`),
    )
    expect(pauseSchedule).toHaveBeenCalledTimes(1)
    expect(second.frozenScheduleIDs).toEqual(["job-1"])
  })

  it("keeps the paused host state visible when listing schedules fails mid-freeze", async () => {
    const server = await fixture()
    const record = await create(server)
    const paused = vi.spyOn(server.backend, "pauseSession")
    vi.spyOn(server.backend, "listSchedules").mockRejectedValue(new Error("host down"))
    const response = await post(server, `/api/companions/${record.id}/freeze`)
    // Accepted partial-state window: the session stays paused, the record has
    // no ids to thaw - the owner recovers with /resume and /tasks (doc 55).
    expect(response.status).toBe(500)
    expect(paused).toHaveBeenCalledWith(record.sessionID)
    expect(server.store.get(server.principal, record.id)?.frozenScheduleIDs).toBeUndefined()
  })

  it("records a schedule deleted while frozen without failing unfreeze", async () => {
    const server = await fixture()
    const record = await create(server)
    vi.spyOn(server.backend, "pauseSession")
    vi.spyOn(server.backend, "listSchedules").mockResolvedValue([schedule("job-1", "active")])
    vi.spyOn(server.backend, "pauseSchedule").mockImplementation(async () => schedule("job-1", "paused"))
    await post(server, `/api/companions/${record.id}/freeze`)
    server.store.update(server.principal, record.id, { frozenScheduleIDs: ["job-1", "job-gone"] })
    vi.spyOn(server.backend, "resumeSchedule").mockImplementation(async (id) => {
      if (id === "job-gone") throw new BackendError("not_found", "Schedule is gone")
      return schedule(id, "active")
    })
    expect((await post(server, `/api/companions/${record.id}/unfreeze`)).status).toBe(200)
    expect(server.store.get(server.principal, record.id)?.frozenScheduleIDs).toEqual([])
  })

  it("scopes every record route to its owner with a fixed 404", async () => {
    const owner = await fixture()
    const record = await create(owner)
    const other = makeServer({
      env: { OPENCHAT_USER: "other" },
      companionStore: owner.store,
    })
    const otherCookie = await login(other)
    expect(await json<{ companions: Companion[] }>(
      await other.app.request("/api/companions", { headers: auth(otherCookie) }),
    )).toEqual({ companions: [] })
    for (const [path, method] of [
      [`/api/companions/${record.id}`, "GET"],
      [`/api/companions/${record.id}`, "PATCH"],
      [`/api/companions/${record.id}`, "DELETE"],
      [`/api/companions/${record.id}/pause`, "POST"],
      [`/api/companions/${record.id}/resume`, "POST"],
      [`/api/companions/${record.id}/freeze`, "POST"],
      [`/api/companions/${record.id}/unfreeze`, "POST"],
    ] as const) {
      const response = await other.app.request(path, {
        method, headers: auth(otherCookie), body: method === "GET" ? undefined : "{}",
      })
      expect(response.status).toBe(404)
      expect((await json<{ error: { code: string } }>(response)).error.code).toBe("not_found")
    }
    expect(owner.store.get(owner.principal, record.id)).toEqual(record)
  })
})
