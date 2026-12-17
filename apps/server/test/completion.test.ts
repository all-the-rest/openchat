import { describe, expect, it } from "vitest"
import type {
  AgentInfo,
  ModelInfo,
  PendingApprovalsResponse,
  PermissionRequest,
  SessionInfo,
} from "@openchat/contracts"
import { aggregatePendingApprovals } from "../src/completion-routes"
import { json, login, makeServer } from "./helpers"

async function newSession(server: ReturnType<typeof makeServer>, cookie: string): Promise<SessionInfo> {
  const response = await server.app.request("/api/sessions", {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: "{}",
  })
  return json<SessionInfo>(response)
}

describe("catalogue routes", () => {
  it("passes the model and agent catalogues through the backend", async () => {
    const server = makeServer()
    const cookie = await login(server)

    const models = await server.app.request("/api/models", { headers: { cookie } })
    expect(models.status).toBe(200)
    const catalogue = await json<ModelInfo[]>(models)
    expect(catalogue).toHaveLength(4)
    expect(catalogue[0]).toEqual({
      id: "fake/echo", name: "Fake Echo", providerID: "fake",
      providerName: "Fake Provider", variants: ["fast", "thorough"],
      contextLimit: 128_000,
      capabilities: { tools: true, reasoning: false, image: false },
      status: "active",
      default: true,
    })
    expect(catalogue.some((model) => model.status === "deprecated")).toBe(true)
    expect(catalogue.filter((model) => model.default).length).toBeLessThanOrEqual(1)

    const agents = await server.app.request("/api/agents", { headers: { cookie } })
    expect(agents.status).toBe(200)
    expect(await json<AgentInfo[]>(agents)).toEqual([
      { id: "build", name: "Build", description: "Deterministic scenario runner" },
    ])
  })

  it("forwards the persisted model and agent with a prompt", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await newSession(server, cookie)

    const prompt = await server.app.request(`/api/sessions/${session.id}/prompt`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({
        text: "hello", model: "fake/echo", variant: "thorough", agent: "build",
      }),
    })
    expect(prompt.status).toBe(200)

    const recorded = await server.app.request(`/api/__fake/prompt/${session.id}`, {
      headers: { cookie },
    })
    expect(recorded.status).toBe(200)
    expect(await json(recorded)).toEqual({
      text: "hello",
      model: "fake/echo",
      variant: "thorough",
      agent: "build",
    })
  })

  it("rejects an oversized choice at the contract boundary", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const prompt = await server.app.request("/api/sessions/ses_1/prompt", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "hello", model: "x".repeat(201) }),
    })
    expect(prompt.status).toBe(400)
  })
})

describe("permission routes", () => {
  it("lists, answers and clears a request", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await newSession(server, cookie)
    const asked = server.backend.askPermission(session.id, "bash", "Run pnpm test", ["pnpm test"])

    const listed = await server.app.request(`/api/sessions/${session.id}/permissions`, {
      headers: { cookie },
    })
    expect(listed.status).toBe(200)
    expect(await json<{ requests: PermissionRequest[] }>(listed)).toEqual({ requests: [asked] })

    const reply = await server.app.request(
      `/api/sessions/${session.id}/permissions/${asked.id}`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ decision: "once" }),
      },
    )
    expect(reply.status).toBe(200)
    const after = await server.app.request(`/api/sessions/${session.id}/permissions`, {
      headers: { cookie },
    })
    expect(await json<{ requests: PermissionRequest[] }>(after)).toEqual({ requests: [] })
  })

  it("rejects an unknown decision with 400", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await newSession(server, cookie)
    const asked = server.backend.askPermission(session.id, "bash", "Run pnpm test")

    const reply = await server.app.request(
      `/api/sessions/${session.id}/permissions/${asked.id}`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ decision: "maybe" }),
      },
    )
    expect(reply.status).toBe(400)
    expect(await json(reply)).toMatchObject({ error: { code: "invalid_request" } })
  })

  it("returns 404 for an unknown permission request", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await newSession(server, cookie)

    const reply = await server.app.request(
      `/api/sessions/${session.id}/permissions/per_missing`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ decision: "deny" }),
      },
    )
    expect(reply.status).toBe(404)
    expect(await json(reply)).toMatchObject({ error: { code: "not_found" } })
  })
})

describe("approval queue aggregation (#73)", () => {
  it("aggregates requests and pending handoffs across sessions with titles", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const first = await newSession(server, cookie)
    const second = await newSession(server, cookie)
    const asked = server.backend.askPermission(second.id, "bash", "Run pnpm test", ["pnpm test"])
    server.backend.seedHandoff(first.id, {
      id: "hand_1",
      sessionID: first.id,
      ruleID: "rule_1",
      tool: "write_file",
      status: "pending",
      detail: { tool: "write_file" },
      createdAt: 1,
      handledAt: null,
    })
    server.backend.seedHandoff(first.id, {
      id: "hand_2",
      sessionID: first.id,
      ruleID: "rule_1",
      tool: "write_file",
      status: "handled",
      detail: null,
      createdAt: 2,
      handledAt: 3,
    })

    const response = await server.app.request("/api/permissions", { headers: { cookie } })
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    const body = await json<PendingApprovalsResponse>(response)
    expect(body.sessionsChecked).toBe(2)
    expect(body.sessionsFailed).toBe(0)
    expect(body.truncated).toBe(false)
    expect(body.handoffsSupported).toBe(true)
    expect(body.requests).toEqual([{ ...asked, sessionTitle: second.title }])
    // Only the pending handoff surfaces; the handled one is filtered out.
    expect(body.handoffs).toHaveLength(1)
    expect(body.handoffs[0]).toMatchObject({
      id: "hand_1",
      sessionID: first.id,
      sessionTitle: first.title,
    })
  })

  it("reports truncation instead of silently claiming every chat was checked", async () => {
    const server = makeServer()
    const cookie = await login(server)
    for (let index = 0; index < 51; index += 1) {
      await newSession(server, cookie)
    }
    const response = await server.app.request("/api/permissions", { headers: { cookie } })
    expect(response.status).toBe(200)
    const body = await json<PendingApprovalsResponse>(response)
    expect(body.sessionsChecked).toBe(50)
    expect(body.sessionsFailed).toBe(0)
    expect(body.truncated).toBe(true)
  })

  it("counts a failed per-session read truthfully and keeps the other rows", async () => {
    type Backend = Parameters<typeof aggregatePendingApprovals>[0]
    const session = (id: string, updated: number) =>
      ({ id, updated, title: `Chat ${id}` }) as unknown as SessionInfo
    const backend = {
      listSessions: async () => [session("ses_ok", 2), session("ses_bad", 1)],
      listPermissions: async (id: string) => {
        if (id === "ses_bad") throw new Error("host hiccup")
        return [{ id: "per_1", sessionID: id, tool: "bash", action: "Run it", resources: [] }]
      },
      listSessionHandoffs: async () => [],
    } as unknown as Backend
    const body = await aggregatePendingApprovals(backend)
    expect(body.sessionsChecked).toBe(1)
    expect(body.sessionsFailed).toBe(1)
    expect(body.requests).toEqual([
      { id: "per_1", sessionID: "ses_ok", tool: "bash", action: "Run it", resources: [], sessionTitle: "Chat ses_ok" },
    ])
    expect(body.handoffsSupported).toBe(true)
  })

  it("preserves host-reported request timestamps through the aggregation", async () => {
    type Backend = Parameters<typeof aggregatePendingApprovals>[0]
    const session = (id: string, updated: number) =>
      ({ id, updated, title: `Chat ${id}` }) as unknown as SessionInfo
    const backend = {
      listSessions: async () => [session("ses_1", 1)],
      listPermissions: async (id: string) => [{
        id: "per_1",
        sessionID: id,
        tool: "bash",
        action: "Run it",
        resources: [],
        createdAt: 1_700_000_000_000,
        expiresAt: 1_700_000_060_000,
      }],
      listSessionHandoffs: async () => [],
    } as unknown as Backend
    const body = await aggregatePendingApprovals(backend)
    expect(body.requests).toEqual([{
      id: "per_1",
      sessionID: "ses_1",
      tool: "bash",
      action: "Run it",
      resources: [],
      createdAt: 1_700_000_000_000,
      expiresAt: 1_700_000_060_000,
      sessionTitle: "Chat ses_1",
    }])
  })

  it("bounds the aggregation by the deadline and counts unfinished chats failed", async () => {
    type Backend = Parameters<typeof aggregatePendingApprovals>[0]
    const session = (id: string, updated: number) =>
      ({ id, updated, title: `Chat ${id}` }) as unknown as SessionInfo
    const backend = {
      listSessions: async () => [session("ses_hang", 2), session("ses_late", 1)],
      listPermissions: async (id: string) => {
        if (id === "ses_hang") return new Promise<never>(() => {})
        return []
      },
      listSessionHandoffs: async () => [],
    } as unknown as Backend
    const body = await aggregatePendingApprovals(backend, { concurrency: 1, budgetMs: 20 })
    expect(body.sessionsChecked).toBe(0)
    expect(body.sessionsFailed).toBe(2)
    expect(body.handoffsSupported).toBe(true)
  })

  it("counts the session list itself against the budget", async () => {
    type Backend = Parameters<typeof aggregatePendingApprovals>[0]
    const session = (id: string, updated: number) =>
      ({ id, updated, title: `Chat ${id}` }) as unknown as SessionInfo
    const backend = {
      listSessions: async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return [session("ses_1", 2), session("ses_2", 1)]
      },
      listPermissions: async () => [],
      listSessionHandoffs: async () => [],
    } as unknown as Backend
    const body = await aggregatePendingApprovals(backend, { budgetMs: 10 })
    expect(body.sessionsChecked).toBe(0)
    expect(body.sessionsFailed).toBe(2)
  })

  it("reports handoffsSupported false only when every completed read was unsupported", async () => {
    type Backend = Parameters<typeof aggregatePendingApprovals>[0]
    const session = (id: string, updated: number) =>
      ({ id, updated, title: `Chat ${id}` }) as unknown as SessionInfo
    const unsupported = Object.assign(new Error("no handoffs"), { code: "unsupported" })
    const live = {
      listSessions: async () => [session("ses_1", 2), session("ses_2", 1)],
      listPermissions: async () => [],
      listSessionHandoffs: async () => { throw unsupported },
    } as unknown as Backend
    expect((await aggregatePendingApprovals(live)).handoffsSupported).toBe(false)

    const flaky = {
      listSessions: async () => [session("ses_1", 2), session("ses_2", 1)],
      listPermissions: async () => [],
      listSessionHandoffs: async (id: string) => {
        if (id === "ses_1") throw new Error("transient outage")
        throw unsupported
      },
    } as unknown as Backend
    const body = await aggregatePendingApprovals(flaky)
    expect(body.handoffsSupported).toBe(true)
    expect(body.sessionsChecked).toBe(2)
    expect(body.sessionsFailed).toBe(0)
  })

  it("creating a standing rule via always shows up in the same fake run", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const session = await newSession(server, cookie)
    const asked = server.backend.askPermission(session.id, "bash", "Run tests", ["pnpm test"])

    const reply = await server.app.request(
      `/api/sessions/${session.id}/permissions/${asked.id}`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ decision: "always" }),
      },
    )
    expect(reply.status).toBe(200)
    const rules = await server.app.request("/api/rules", { headers: { cookie } })
    const stored = await json<{ actionPattern: unknown; mode: string }[]>(rules)
    expect(stored).toHaveLength(1)
    expect(stored[0]?.mode).toBe("auto")
  })
})

describe("route authentication", () => {
  it("requires a session on every new route", async () => {
    const server = makeServer()
    const session = await newSession(server, await login(server))
    const base = `/api/sessions/${session.id}`
    const paths: Array<[string, RequestInit]> = [
      ["/api/models", {}],
      ["/api/agents", {}],
      ["/api/permissions", {}],
      [`${base}/permissions`, {}],
      [`${base}/permissions/per_1`, { method: "POST", body: "{}" }],
      ["/api/__fake/permission", { method: "POST", body: "{}" }],
      [`/api/__fake/prompt/${session.id}`, {}],
    ]
    for (const [path, init] of paths) {
      const response = await server.app.request(path, {
        ...init,
        headers: { "content-type": "application/json" },
      })
      expect(response.status, path).toBe(401)
    }
  })
})
