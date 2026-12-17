import type { Companion } from "@openchat/contracts"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { api } from "../src/api/client"

const fetchMock = vi.fn()

const companion: Companion = {
  id: "cmp_1",
  agentID: "general",
  sessionID: "ses_1",
  displayName: "Mia",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("companion API client", () => {
  it("unwraps the list response", async () => {
    fetchMock.mockResolvedValue(json({ companions: [companion] }))
    await expect(api.listCompanions()).resolves.toEqual([companion])
    expect(fetchMock).toHaveBeenCalledWith("/api/companions", expect.any(Object))
  })

  it("creates with the contract body and returns the record", async () => {
    fetchMock.mockResolvedValue(json(companion, 201))
    await expect(api.createCompanion({ displayName: "Mia", agentID: "build" })).resolves.toEqual(
      companion,
    )
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe("/api/companions")
    expect(init?.method).toBe("POST")
    expect(JSON.parse(String(init?.body))).toEqual({ displayName: "Mia", agentID: "build" })
  })

  it("reads, updates and deletes one owned record", async () => {
    fetchMock.mockResolvedValueOnce(json(companion))
    await expect(api.getCompanion("cmp_1")).resolves.toEqual(companion)

    fetchMock.mockResolvedValueOnce(json({ ...companion, displayName: "Mia 2" }))
    await api.updateCompanion("cmp_1", { displayName: "Mia 2" })
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/companions/cmp_1",
      expect.objectContaining({ method: "PATCH" }),
    )

    fetchMock.mockResolvedValueOnce(json({ ok: true }))
    await expect(api.deleteCompanion("cmp_1")).resolves.toEqual({ ok: true })
  })

  it("encodes opaque ids in every path", async () => {
    fetchMock.mockResolvedValue(json(companion))
    await api.getCompanion("a/b c")
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/companions/a%2Fb%20c")
  })

  it("posts each lifecycle action to its own route", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(json({ ok: true })))
    await api.pauseCompanion("cmp_1")
    await api.resumeCompanion("cmp_1")
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/companions/cmp_1/pause",
      "/api/companions/cmp_1/resume",
    ])
    expect(fetchMock.mock.calls.every((call) => call[1]?.method === "POST")).toBe(true)
  })

  it("returns the updated record from freeze and unfreeze", async () => {
    const frozen = { ...companion, frozenScheduleIDs: ["sch_1"] }
    fetchMock.mockResolvedValueOnce(json(frozen))
    await expect(api.freezeCompanion("cmp_1")).resolves.toEqual(frozen)

    fetchMock.mockResolvedValueOnce(json({ ...companion, frozenScheduleIDs: [] }))
    await expect(api.unfreezeCompanion("cmp_1")).resolves.toEqual({ ...companion, frozenScheduleIDs: [] })
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/companions/cmp_1/freeze",
      "/api/companions/cmp_1/unfreeze",
    ])
  })
})
