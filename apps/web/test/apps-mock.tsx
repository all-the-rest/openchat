import type { AppServer, AppsResponse, ServerInfo } from "@openchat/contracts"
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
        servers: [...mock.fixture.servers, { name, title: name, status: "disabled", managedBy: "api" }],
      }
      return mockJson({ name, description: body.description ?? null, transport: "url", status: "disabled", managedBy: "api" }, 201)
    }
    const tools = /^\/api\/apps\/([^/]+)\/tools$/.exec(url)
    if (tools && method === "GET") {
      if (mock.toolsHold !== null) { const hold = mock.toolsHold; mock.toolsHold = null; await hold }
      if (mock.toolsQueue.length > 0) { const next = mock.toolsQueue.shift(); return next instanceof Response ? next : mockJson(next) }
      const name = decodeURIComponent(tools[1] ?? "")
      const tool = { server: name, name: "ping", description: "Fake connectivity probe tool.", classification: "read", enabled: false, mode: "ask", pending: true, approved: false, status: "pending-review" }
      return mockJson({ name, status: "ready", protocolVersion: "fake-1", eventsCapable: false, disabled: false, description: null, tools: [tool] })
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

export function renderAppsPage(withSurface = false) {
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
        <MemoryRouter initialEntries={["/apps"]}>{tree}</MemoryRouter>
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
