import type { ArtifactResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "../src/App"
import { ArtifactsAlias } from "../src/artifacts/LibraryRoutes"

const mocks = vi.hoisted(() => ({
  api: {
    info: vi.fn(),
    fallback: vi.fn(),
    models: vi.fn(),
    agents: vi.fn(),
    providerStatus: vi.fn(),
    artifacts: vi.fn(),
    artifact: vi.fn(),
  },
  auth: {
    status: "authenticated" as string,
    user: "owner",
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  },
  createSession: vi.fn(async () => ({
    id: "ses_new",
    title: "",
    directory: "",
    created: 0,
    updated: 0,
    pinned: false,
    archived: false,
    paused: false,
  })),
  refreshSessions: vi.fn(async () => {}),
  setFlags: vi.fn(async () => ({ id: "s1" })),
}))

vi.mock("../src/api/client", () => ({
  ApiError: class ApiError extends Error {
    status?: number
    code?: string
  },
  api: mocks.api,
}))

vi.mock("../src/auth/provider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => mocks.auth,
}))

vi.mock("../src/chat/sessions", () => ({
  SessionsProvider: ({ children }: { children: ReactNode }) => children,
  useSessions: () => ({
    sessions: [],
    loading: false,
    failed: false,
    refresh: mocks.refreshSessions,
    create: mocks.createSession,
    setFlags: mocks.setFlags,
  }),
}))

const SIG = "s".repeat(43)

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  const id = overrides.id ?? "a".repeat(64)
  return {
    id,
    title: "Interest calculator",
    bytes: 4096,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: `https://artifacts.example.test/a/${id}?exp=1763488800&sig=${SIG}`,
    expiresAt: "2026-11-18T13:00:00.000Z",
    ...overrides,
  }
}

const htmlDoc = () => artifact({ id: "1".repeat(64), title: "Calculator", mime: "text/html" })
const pngImage = () =>
  artifact({ id: "3".repeat(64), title: "Chart", mime: "image/png" })

function infoDefaults() {
  mocks.api.info.mockResolvedValue({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    code: { configured: false, expectedVersion: "2" },
    apps: { available: false },
    // The pin the fixture URLs are minted on (#104): the provider passes it
    // to the library partition, and a missing origin now fails closed.
    artifacts: { available: true, origin: "https://artifacts.example.test" },
  })
  mocks.api.fallback.mockResolvedValue({
    configured: false,
    invalid: false,
    chain: [],
    paidDailyCap: 0,
    paidTurnsToday: 0,
    turnsToday: 0,
  })
  mocks.api.models.mockResolvedValue([])
  mocks.api.agents.mockResolvedValue([])
  mocks.api.providerStatus.mockResolvedValue({ providers: [] })
  mocks.api.artifacts.mockResolvedValue([htmlDoc()])
}

function renderApp(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  for (const fn of [
    ...Object.values(mocks.api),
    mocks.auth.signIn,
    mocks.auth.signOut,
    mocks.auth.retry,
    mocks.createSession,
    mocks.refreshSessions,
    mocks.setFlags,
  ]) {
    fn.mockReset()
  }
  mocks.auth.status = "authenticated"
  mocks.auth.signIn.mockImplementation(async () => {
    mocks.auth.status = "authenticated"
  })
  infoDefaults()
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("library/images routing in App", () => {
  it("authenticated /library renders inside the mounted shell", async () => {
    renderApp("/library")
    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument()
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
    expect(screen.getByTestId("library-scroll")).toHaveClass("overflow-y-auto")
    expect(screen.getByTestId("library-scroll").firstElementChild).toHaveClass("max-w-[768px]")
  })

  it("authenticated /images renders its own page inside the shell", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage()])
    renderApp("/images")
    expect(await screen.findByRole("heading", { level: 1, name: "Images" })).toBeInTheDocument()
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
  })

  it("/artifacts deep link redirects to /library instead of breaking", async () => {
    renderApp("/artifacts")
    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument()
    expect(screen.getByTestId("library-scroll")).toBeInTheDocument()
  })

  it("unauthenticated /library round-trips through login back to /library", async () => {
    const user = userEvent.setup()
    mocks.auth.status = "unauthenticated"
    renderApp("/library")

    expect(await screen.findByTestId("login-email")).toBeInTheDocument()
    await user.type(screen.getByTestId("login-email"), "owner@localhost")
    await user.type(screen.getByTestId("login-password"), "test-password")
    await user.click(screen.getByTestId("login-submit"))

    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeInTheDocument()
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
  })

  it("unauthenticated /images round-trips through login back to /images", async () => {
    const user = userEvent.setup()
    mocks.auth.status = "unauthenticated"
    renderApp("/images")

    expect(await screen.findByTestId("login-email")).toBeInTheDocument()
    await user.type(screen.getByTestId("login-email"), "owner@localhost")
    await user.type(screen.getByTestId("login-password"), "test-password")
    await user.click(screen.getByTestId("login-submit"))

    expect(await screen.findByRole("heading", { level: 1, name: "Images" })).toBeInTheDocument()
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
  })

  it("unconfigured artifacts surface sends /library to chat and never reads the list", async () => {
    mocks.api.info.mockResolvedValue({
      code: { configured: false, expectedVersion: "2" },
      apps: { available: false },
      artifacts: { available: false },
    })
    renderApp("/library")

    // Redirected to the landing seat (its first-run gate, with no models mocked).
    expect(await screen.findByText(/No model is available yet/)).toBeInTheDocument()
    expect(screen.queryByTestId("library-scroll")).toBeNull()
    expect(mocks.api.artifacts).not.toHaveBeenCalled()
  })

  it.each([
    ["/images", "images-scroll"],
    ["/artifacts", "library-scroll"],
  ])("unconfigured artifacts surface sends %s to chat and never reads the list", async (path, scrollTestId) => {
    mocks.api.info.mockResolvedValue({
      code: { configured: false, expectedVersion: "2" },
      apps: { available: false },
      artifacts: { available: false },
    })
    renderApp(path)

    expect(await screen.findByText(/No model is available yet/)).toBeInTheDocument()
    expect(screen.queryByTestId(scrollTestId)).toBeNull()
    expect(mocks.api.artifacts).not.toHaveBeenCalled()
    expect(mocks.api.artifact).not.toHaveBeenCalled()
  })

  it("unconfigured artifacts surface sends the viewer route to chat and reads nothing", async () => {
    mocks.api.info.mockResolvedValue({
      code: { configured: false, expectedVersion: "2" },
      apps: { available: false },
      artifacts: { available: false },
    })
    renderApp(`/artifacts/${"a".repeat(64)}`)

    expect(await screen.findByText(/No model is available yet/)).toBeInTheDocument()
    expect(mocks.api.artifacts).not.toHaveBeenCalled()
    expect(mocks.api.artifact).not.toHaveBeenCalled()
  })
})

describe("artifacts alias", () => {
  function LocationProbe() {
    const location = useLocation()
    return <output data-testid="alias-probe">{`${location.pathname}${location.search}${location.hash}`}</output>
  }

  it("preserves the query string and drops the hash", async () => {
    render(
      <MemoryRouter initialEntries={["/artifacts?x=1#frag"]}>
        <Routes>
          <Route path="/artifacts" element={<ArtifactsAlias />} />
          <Route path="/library" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByTestId("alias-probe")).toHaveTextContent("/library?x=1")
  })
})
