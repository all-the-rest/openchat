import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { AppShell } from "../src/components/AppShell"
import { bannerNoticeSeat } from "../src/components/OfflineBanner"
import { I18nProvider } from "../src/i18n/provider"
import { LandingPage } from "../src/pages/LandingPage"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({ info: vi.fn(), create: vi.fn() }))
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

vi.mock("../src/api/client", () => ({ api: mocks }))

// jsdom has no wasm: record the banner island contract while the React host
// keeps the accessible/visible notice text and the Retry button.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={island === "openchat-banner-notice" ? "h-[var(--banner-notice-seat)] w-full" : ""}
      />
    )
  },
}))

vi.mock("../src/auth/provider", () => ({
  useAuthOrNull: () => null,
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: [],
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: mocks.create,
  }),
}))

type Listener = (event: MessageEvent) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []

  readonly url: string
  closed = false
  private listeners = new Map<string, Set<Listener>>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string): void {
    const event = { type } as MessageEvent
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function stream(): FakeEventSource {
  const instance = FakeEventSource.instances.at(-1)
  if (!instance) throw new Error("EventSource was not created")
  return instance
}

const healthy = {
  host: { reachable: true },
  apps: { available: true },
}

const down = {
  host: { reachable: false },
  apps: { available: true },
}

function renderShell(entry: string) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[entry]}>
          <SurfaceProvider>
            <EventStreamProvider>
              <Routes>
                <Route element={<AppShell />}>
                  <Route index element={<LandingPage />} />
                  <Route path="/search" element={<p>search page</p>} />
                </Route>
              </Routes>
            </EventStreamProvider>
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

/**
 * The desktop sidebar renders only on wide viewports; it is the test's settle
 * signal for the info-driven state, so ask for the wide layout explicitly.
 */
function stubWideViewport() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width: 1024px"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(() => {
  stubWideViewport()
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  mocks.info.mockReset()
  mocks.create.mockReset()
  mocks.create.mockResolvedValue({
    id: "ses_new",
    title: "",
    directory: "",
    created: 0,
    updated: 0,
    pinned: false,
    archived: false,
    paused: false,
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("host unreachable banner", () => {
  it("is absent while the host answers", async () => {
    mocks.info.mockResolvedValue(healthy)
    renderShell("/")

    // The sidebar entry renders only after the reachable answer was applied.
    await screen.findByTestId("nav-apps")
    expect(screen.queryByTestId("host-unreachable")).toBeNull()
  })

  it("appears on a protected route as a polite status directly under the bar", async () => {
    mocks.info.mockResolvedValue(down)
    renderShell("/search")

    const banner = await screen.findByTestId("host-unreachable")
    expect(await screen.findByText("search page")).toBeInTheDocument()
    expect(banner).toHaveAttribute("role", "status")
    expect(banner).toHaveAttribute("aria-live", "polite")
    expect(banner).toHaveTextContent("OpenCode host not reachable")
    expect(banner).toHaveTextContent("The app is running, but the OpenCode host did not answer.")
    // F13 wraps the banners: the wrapper sits directly under the bar and
    // holds the banner (this assertion predates the wrapper; same failure at HEAD).
    expect(screen.getByTestId("app-bar").nextElementSibling).toBe(screen.getByTestId("app-banners"))
    expect(screen.getByTestId("app-banners")).toContainElement(banner)
    expect(banner).toContainElement(screen.getByRole("button", { name: "Retry" }))

    const surface = within(banner).getByTestId("rune-surface")
    expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-banner-notice")
    expect(surface.className).toContain("h-[var(--banner-notice-seat)]")
    expect(seen.filter((entry) => entry.island === "openchat-banner-notice").at(-1)?.props).toEqual({
      titleText: "OpenCode host not reachable",
      hintText: "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back.",
      tone: "warning",
      seat: bannerNoticeSeat(
        "OpenCode host not reachable",
        "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back.",
      ),
    })
    expect(bannerNoticeSeat(
      "OpenCode host not reachable",
      "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back.",
    )).toBe(60)
    expect(bannerNoticeSeat(
      "OpenCode host not reachable",
      "The app is running, but the OpenCode host did not answer. Retry once the tunnel is back.",
      true,
    )).toBe(64)
  })

  it("treats a failed info request as unreachable", async () => {
    mocks.info.mockRejectedValue(new Error("bff down"))
    renderShell("/search")

    expect(await screen.findByTestId("host-unreachable")).toBeInTheDocument()
  })

  it("retries /api/info once and hides the banner when the host is back", async () => {
    const user = userEvent.setup()
    mocks.info.mockResolvedValueOnce(down)
    renderShell("/search")

    await screen.findByTestId("host-unreachable")
    expect(mocks.info).toHaveBeenCalledTimes(1)

    mocks.info.mockResolvedValue(healthy)
    await user.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => expect(screen.queryByTestId("host-unreachable")).toBeNull())
    expect(mocks.info).toHaveBeenCalledTimes(2)
  })

  it("follows the event stream: appears when it drops, clears when it reopens", async () => {
    mocks.info.mockResolvedValue(healthy)
    renderShell("/search")
    await screen.findByText("search page")
    expect(mocks.info).toHaveBeenCalledTimes(1)

    // The first open is the initial connection; the host is up, so no re-read.
    act(() => stream().emit("open"))
    expect(mocks.info).toHaveBeenCalledTimes(1)

    // A dropped stream is the outage signal; the info read says the host is down.
    mocks.info.mockResolvedValue(down)
    act(() => stream().emit("error"))
    expect(await screen.findByTestId("host-unreachable")).toBeInTheDocument()
    expect(mocks.info).toHaveBeenCalledTimes(2)

    // The reopened stream is the recovery signal; the banner clears on its own.
    mocks.info.mockResolvedValue(healthy)
    act(() => stream().emit("open"))
    await waitFor(() => expect(screen.queryByTestId("host-unreachable")).toBeNull())
    expect(mocks.info).toHaveBeenCalledTimes(3)
  })
})

describe("composer during a host outage", () => {
  it("keeps the draft, blocks send, and re-enables it after a reachable retry", async () => {
    const user = userEvent.setup()
    mocks.info.mockResolvedValue(down)
    renderShell("/")

    await screen.findByTestId("host-unreachable")
    const composer = screen.getByTestId("composer") as HTMLTextAreaElement
    await user.type(composer, "draft while down")

    expect(composer).toBeEnabled()
    expect(composer).toHaveValue("draft while down")
    expect(screen.getByTestId("send")).toBeDisabled()

    // Enter edits the draft instead of firing a request that cannot succeed.
    await user.type(composer, "{Enter}")
    expect(mocks.create).not.toHaveBeenCalled()

    mocks.info.mockResolvedValue(healthy)
    await user.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(screen.queryByTestId("host-unreachable")).toBeNull()
    expect(composer).toHaveValue("draft while down\n")

    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1))
  })
})
