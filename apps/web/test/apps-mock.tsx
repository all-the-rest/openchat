import type {
  AppServer,
  AppsResponse,
  GoogleStatus,
  McpToolPolicy,
  ServerInfo,
} from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { vi } from "vitest"
import { AppsPage } from "../src/apps/AppsPage"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/** Shared fetch harness for the /apps setup + lifecycle suites. */
export const fetchMock = vi.fn()

export const mock = {
  fixture: { available: true, servers: [], skills: [] } as AppsResponse,
  mode: "fake" as ServerInfo["mode"],
  createFailure: null as Response | null,
  deleteFailure: null as Response | null,
  testResult: null as Record<string, unknown> | null,
  reconnectResult: null as Record<string, unknown> | null,
  toolsQueue: [] as unknown[],
  creates: [] as Array<Record<string, unknown>>,
  /** When set, the create POST waits for it (busy-focus trap tests). */
  createHold: null as Promise<void> | null,
  /** When set, a test probe waits for it (focus-restore interleaving). */
  testHold: null as Promise<void> | null,
  /** When set, the DELETE waits for it (remove busy-containment). */
  deleteHold: null as Promise<void> | null,
  /** When set, the next tools GET waits for it, then clears (sequencing). */
  toolsHold: null as Promise<void> | null,
  /** Per-server tool rows of the detail panel (#71); seeded per test. */
  toolStore: {} as Record<string, McpToolPolicy[]>,
  /** Every per-tool request (refresh/approve/patch/run), in order. */
  toolRequests: [] as Array<{ method: string; url: string; body: unknown }>,
  /** One-shot failures for the per-tool endpoints. */
  toolsFailure: null as Response | null,
  patchFailure: null as Response | null,
  approveFailure: null as Response | null,
  refreshFailure: null as Response | null,
  runFailure: null as Response | null,
  /** Queued refresh answers (detail objects), consumed one per refresh. */
  refreshQueue: [] as unknown[],
  /** When set, runs answer this result payload instead of echoing arguments. */
  runResult: null as unknown,
  /** When set, the next PATCH waits for it, then clears (focus tests). */
  patchHold: null as Promise<void> | null,
  /** When set, the next run POST waits for it, then clears. */
  runHold: null as Promise<void> | null,
  /** Google status fixture (#87); null answers the honest 501 unsupported. */
  googleStatus: null as GoogleStatus | null,
  googleStatusFailure: null as Response | null,
  /** When set, the next status GET waits for it, then clears (no-flash tests). */
  googleStatusHold: null as Promise<void> | null,
  googleLoginUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=fake-state-1&code_challenge=cc",
  googleLoginFailure: null as Response | null,
  /** When set, the login-url POST waits for it, then clears (in-flight focus tests). */
  googleLoginHold: null as Promise<void> | null,
  googleDisconnectFailure: null as Response | null,
  googleDisconnects: 0,
}

export function resetMock(): void {
  window.localStorage.clear()
  mock.fixture = { available: true, servers: [], skills: [] }
  mock.mode = "fake"
  mock.createFailure = null
  mock.deleteFailure = null
  mock.testResult = null
  mock.reconnectResult = null
  mock.toolsQueue = []
  mock.creates = []
  mock.createHold = null
  mock.testHold = null
  mock.deleteHold = null
  mock.toolsHold = null
  mock.toolStore = {}
  mock.toolRequests = []
  mock.toolsFailure = null
  mock.patchFailure = null
  mock.approveFailure = null
  mock.refreshFailure = null
  mock.runFailure = null
  mock.refreshQueue = []
  mock.runResult = null
  mock.patchHold = null
  mock.runHold = null
  mock.googleStatus = null
  mock.googleStatusFailure = null
  mock.googleStatusHold = null
  mock.googleLoginUrl =
    "https://accounts.google.com/o/oauth2/v2/auth?state=fake-state-1&code_challenge=cc"
  mock.googleLoginFailure = null
  mock.googleLoginHold = null
  mock.googleDisconnectFailure = null
  mock.googleDisconnects = 0
}

/** One seeded tool row of the detail panel; defaults are an approved row. */
export function toolRowData(
  overrides: Partial<McpToolPolicy> & { name: string },
): McpToolPolicy {
  const row: McpToolPolicy = {
    server: "filesystem",
    description: "",
    classification: "unknown",
    enabled: false,
    mode: "ask",
    pending: false,
    approved: true,
    status: "approved",
    ...overrides,
  }
  if (row.pending && overrides.status === undefined) row.status = "pending-review"
  return row
}

/** The detail envelope the tools endpoints answer with. */
export function toolDetailData(name: string, tools: McpToolPolicy[]) {
  return {
    name,
    status: "ready",
    protocolVersion: "fake-1",
    eventsCapable: false,
    disabled: false,
    description: null,
    tools,
  }
}

export function mockJson(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  })
}

export function mockError(status: number, code: string, headers: HeadersInit = {}): Response {
  return mockJson({ error: { code, message: "upstream detail token=do-not-show" } }, status, headers)
}

export function serverRowData(overrides: Partial<AppServer> & { name: string }): AppServer {
  return { status: "connected", ...overrides }
}

export function installFetchMock(): void {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/info") {
      return mockJson({
        host: { reachable: true },
        server: { version: "test", mode: mock.mode, workspace: "/workspace" },
        models: [],
        code: { configured: true, expectedVersion: "2" },
        apps: { available: true },
        artifacts: { available: false },
      })
    }
    if (url === "/api/apps" && method === "GET") return mockJson(mock.fixture)
    if (url === "/api/apps" && method === "POST") {
      if (mock.createHold !== null) await mock.createHold
      if (mock.createFailure) return mock.createFailure
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      mock.creates.push(body)
      const name = String(body.name)
      mock.fixture = {
        ...mock.fixture,
        // Live list rows carry no owner field (see live-apps.ts); Hans/fake do.
        servers: [...mock.fixture.servers, {
          name, title: name, status: "disabled", managedBy: "api",
        }],
      }
      return mockJson({ name, description: body.description ?? null, transport: "url", status: "disabled", managedBy: "api" }, 201)
    }
    const storeOf = (name: string): McpToolPolicy[] => {
      if (!mock.toolStore[name]) {
        mock.toolStore[name] = [
          {
            server: name,
            name: "ping",
            description: "Fake connectivity probe tool.",
            classification: "read",
            enabled: false,
            mode: "ask",
            pending: true,
            approved: false,
            status: "pending-review",
            inputSchema: { type: "object", properties: {} },
          },
        ]
      }
      return mock.toolStore[name] as McpToolPolicy[]
    }
    const detailOf = (name: string) => toolDetailData(name, storeOf(name).map((t) => ({ ...t })))
    const recordTool = (body: unknown) => {
      mock.toolRequests.push({ method, url, body })
    }
    const jsonBody = () => JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>

    const tools = /^\/api\/apps\/([^/]+)\/tools$/.exec(url)
    if (tools && method === "GET") {
      if (mock.toolsHold !== null) { const hold = mock.toolsHold; mock.toolsHold = null; await hold }
      if (mock.toolsQueue.length > 0) { const next = mock.toolsQueue.shift(); return next instanceof Response ? next : mockJson(next) }
      if (mock.toolsFailure) return mock.toolsFailure
      return mockJson(detailOf(decodeURIComponent(tools[1] ?? "")))
    }
    const refresh = /^\/api\/apps\/([^/]+)\/tools\/refresh$/.exec(url)
    if (refresh && method === "POST") {
      recordTool(null)
      if (mock.refreshFailure) return mock.refreshFailure
      const name = decodeURIComponent(refresh[1] ?? "")
      if (mock.refreshQueue.length > 0) {
        const next = mock.refreshQueue.shift()
        if (next instanceof Response) return next
        const detail = next as { tools?: McpToolPolicy[] }
        mock.toolStore[name] = (detail.tools ?? []).map((t) => ({ ...t }))
        return mockJson(next)
      }
      return mockJson(detailOf(name))
    }
    const approve = /^\/api\/apps\/([^/]+)\/tools\/approve$/.exec(url)
    if (approve && method === "POST") {
      const body = jsonBody()
      recordTool(body)
      if (mock.approveFailure) return mock.approveFailure
      const name = decodeURIComponent(approve[1] ?? "")
      const tools = storeOf(name)
      const mark = (row: McpToolPolicy) => {
        row.pending = false
        row.approved = true
        row.status = "approved"
      }
      if (body.all === true) {
        tools.forEach(mark)
      } else if (Array.isArray(body.tools)) {
        for (const wanted of body.tools as string[]) {
          const row = tools.find((t) => t.name === wanted)
          if (!row) return mockError(404, "not_found")
          mark(row)
        }
      } else {
        return mockError(400, "invalid_request")
      }
      return mockJson(detailOf(name))
    }
    const run = /^\/api\/apps\/([^/]+)\/tools\/([^/]+)\/run$/.exec(url)
    if (run && method === "POST") {
      const body = jsonBody()
      recordTool(body)
      if (mock.runHold !== null) { const hold = mock.runHold; mock.runHold = null; await hold }
      if (mock.runFailure) return mock.runFailure
      const name = decodeURIComponent(run[1] ?? "")
      const toolName = decodeURIComponent(run[2] ?? "")
      const row = storeOf(name).find((t) => t.name === toolName)
      if (!row) return mockError(404, "not_found")
      if (row.pending || !row.enabled || row.mode === "block") return mockError(409, "conflict")
      if (row.mode === "ask" && body.approved !== true) return mockError(409, "conflict")
      return mockJson({
        server: name,
        tool: toolName,
        ok: true,
        result: mock.runResult !== null ? mock.runResult : { arguments: body.arguments },
      })
    }
    const patch = /^\/api\/apps\/([^/]+)\/tools\/([^/]+)$/.exec(url)
    if (patch && method === "PATCH") {
      const body = jsonBody()
      recordTool(body)
      if (mock.patchHold !== null) { const hold = mock.patchHold; mock.patchHold = null; await hold }
      if (mock.patchFailure) return mock.patchFailure
      const name = decodeURIComponent(patch[1] ?? "")
      const toolName = decodeURIComponent(patch[2] ?? "")
      const row = storeOf(name).find((t) => t.name === toolName)
      if (!row) return mockError(404, "not_found")
      if (row.pending && body.enabled === true) return mockError(409, "conflict")
      if (typeof body.enabled === "boolean") row.enabled = body.enabled
      if (body.mode === "allow" || body.mode === "ask" || body.mode === "block") row.mode = body.mode
      return mockJson({ ...row })
    }
    const probe = /^\/api\/apps\/([^/]+)\/(test|reconnect)$/.exec(url)
    if (probe && method === "POST") {
      const name = decodeURIComponent(probe[1] ?? "")
      if (probe[2] === "test") {
        if (mock.testHold !== null) await mock.testHold
        // Side-effect-free probe (Hans): ready here connects nothing.
        if (mock.testResult !== null) return mockJson(mock.testResult)
        return mockJson({ name, status: "ready", error: null, protocolVersion: "fake-1", tools: ["ping"], toolCount: 1 })
      }
      if (mock.reconnectResult !== null) return mockJson(mock.reconnectResult)
      mock.fixture = {
        ...mock.fixture,
        servers: mock.fixture.servers.map((entry) =>
          entry.name === name ? { ...entry, status: "connected", error: undefined } : entry,
        ),
      }
      return mockJson({ name, status: "ready", error: null, protocolVersion: "fake-1", tools: ["ping"], toolCount: 1 })
    }
    const action = /^\/api\/apps\/([^/]+)\/(connect|disconnect)$/.exec(url)
    if (action && method === "POST") {
      const name = decodeURIComponent(action[1] ?? "")
      mock.fixture = {
        ...mock.fixture,
        servers: mock.fixture.servers.map((entry) =>
          entry.name === name ? { ...entry, status: action[2] === "connect" ? "connected" : "pending" } : entry,
        ),
      }
      return new Response(null, { status: 204 })
    }
    if (url === "/api/auth/google/status" && method === "GET") {
      if (mock.googleStatusHold !== null) { const hold = mock.googleStatusHold; mock.googleStatusHold = null; await hold }
      if (mock.googleStatusFailure) return mock.googleStatusFailure
      if (mock.googleStatus === null) return mockError(501, "unsupported")
      return mockJson(mock.googleStatus)
    }
    if (url === "/api/auth/google/login-url" && method === "POST") {
      if (mock.googleLoginHold !== null) { const hold = mock.googleLoginHold; mock.googleLoginHold = null; await hold }
      if (mock.googleLoginFailure) return mock.googleLoginFailure
      return mockJson({ url: mock.googleLoginUrl })
    }
    if (url === "/api/auth/google/disconnect" && method === "POST") {
      if (mock.googleDisconnectFailure) return mock.googleDisconnectFailure
      mock.googleDisconnects += 1
      mock.googleStatus = { state: "disconnected", account: null, scopes: [] }
      return mockJson({ ok: true })
    }
    if (url === "/api/email" && method === "GET") {
      // The email surface is off by default in the shared harness; the email
      // suite renders its card with a dedicated fetch mock instead.
      return mockError(404, "not_found")
    }
    const remove = /^\/api\/apps\/([^/]+)$/.exec(url)
    if (remove && method === "DELETE") {
      if (mock.deleteHold !== null) await mock.deleteHold
      if (mock.deleteFailure) return mock.deleteFailure
      const name = decodeURIComponent(remove[1] ?? "")
      mock.fixture = { ...mock.fixture, servers: mock.fixture.servers.filter((entry) => entry.name !== name) }
      return mockJson({ ok: true })
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
}

export function renderAppsPage(withSurface = false, entry = "/apps") {
  const page = <AppsPage />
  const routed = (
    <Routes>
      <Route path="/apps" element={page} />
    </Routes>
  )
  const tree: ReactNode = withSurface ? <SurfaceProvider>{routed}</SurfaceProvider> : routed
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[entry]}>{tree}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

/** The list item that carries the server's title (dialog may reuse the name). */
export function rowOf(title: string): HTMLElement {
  const match = screen.getAllByText(title).find((element) => element.closest("li") !== null)
  const row = match?.closest("li")
  if (!(row instanceof HTMLElement)) throw new Error(`no row for ${title}`)
  return row
}

export async function openAddDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Add server" }))
  return screen.findByRole("dialog", { name: "Add MCP server" })
}

export async function fillValidForm(
  user: ReturnType<typeof userEvent.setup>,
  options: { name?: string; url?: string; token?: string } = {},
) {
  await user.type(screen.getByLabelText(/Name \(required\)/), options.name ?? "docs-mcp")
  await user.type(screen.getByLabelText(/Endpoint URL/), options.url ?? "https://example.test/mcp")
  if (options.token !== undefined) {
    await user.selectOptions(screen.getByLabelText("Authentication"), "bearer")
    await user.type(screen.getByLabelText(/Token or header value/), options.token)
  }
  await user.click(screen.getByTestId("apps-add-ack"))
}
