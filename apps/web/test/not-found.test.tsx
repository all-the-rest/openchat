import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "../src/App"
import { I18nProvider } from "../src/i18n/provider"
import { boundedNotFoundPath, notFoundCopySeat, NotFoundPage } from "../src/pages/NotFoundPage"

// jsdom has no wasm: record the island contract while the React h1/p and links
// keep the accessible/visible copy and actions. Rust tests cover the visuals.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))

const mocks = vi.hoisted(() => ({
  api: {
    info: vi.fn(),
    fallback: vi.fn(),
    models: vi.fn(),
    agents: vi.fn(),
    providerStatus: vi.fn(),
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
  // The settings nav asks optionally; no management role here.
  useAuthOrNull: () => null,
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

function infoDefaults() {
  mocks.api.info.mockResolvedValue({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    apps: { available: false },
    artifacts: { available: true },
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
}

/** The not-found route in isolation, with stub landing/search seats. */
function renderNotFound(initialEntry: string, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<p data-testid="landing-stub">landing seat</p>} />
          <Route path="/search" element={<p data-testid="search-stub">search seat</p>} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function renderApp(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  seen.length = 0
  window.localStorage.clear()
  document.title = "OpenChat"
  for (const fn of [...Object.values(mocks.api), mocks.auth.signIn, mocks.auth.signOut, mocks.auth.retry, mocks.createSession, mocks.refreshSessions, mocks.setFlags]) {
    fn.mockReset()
  }
  mocks.auth.status = "authenticated"
  mocks.auth.signIn.mockImplementation(async () => {
    mocks.auth.status = "authenticated"
  })
  infoDefaults()
})

afterEach(() => {
  document.title = "OpenChat"
  window.localStorage.clear()
})

describe("not-found view (component, MV-06)", () => {
  it("renders h1, path explanation and both actions at the unknown URL (en)", async () => {
    renderNotFound("/no-such-page")

    const heading = screen.getByRole("heading", { name: "Page not found", level: 1 })
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(
      screen.getByText("The page /no-such-page does not exist or has moved."),
    ).toBeInTheDocument()

    const primary = screen.getByRole("link", { name: "Start a new chat" })
    expect(primary).toHaveAttribute("href", "/")
    expect(primary).toHaveClass("btn", "btn-primary", "min-h-[44px]")
    const secondary = screen.getByRole("link", { name: "Search chats" })
    expect(secondary).toHaveAttribute("href", "/search")
    expect(secondary).toHaveClass("btn", "btn-ghost", "min-h-[44px]")

    // Centred narrow column: 768px cap with 16px mobile insets.
    const view = screen.getByTestId("not-found")
    expect(view).toHaveClass("flex", "min-h-0", "flex-1")
    expect(view.firstElementChild).toHaveClass("max-w-[768px]", "px-4", "mx-auto")

    // Route-change arrival (settings `useHeadingFocus` precedent): the sole
    // h1 is focusable and receives focus on mount.
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(heading).toHaveClass("outline-none")
    await waitFor(() => expect(heading).toHaveFocus())

    expect(document.title).toBe("Page not found")
  })

  it("primary action navigates to / and restores the previous title on unmount", async () => {
    const user = userEvent.setup()
    renderNotFound("/no-such-page")
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument()
    expect(document.title).toBe("Page not found")

    await user.click(screen.getByRole("link", { name: "Start a new chat" }))

    expect(await screen.findByTestId("landing-stub")).toBeInTheDocument()
    expect(screen.queryByTestId("not-found")).not.toBeInTheDocument()
    expect(document.title).toBe("OpenChat")
    // The primary action creates nothing: it only navigates to the landing
    // composer (session creation happens on send, not on mount).
    expect(mocks.createSession).not.toHaveBeenCalled()
  })

  it("secondary action navigates to /search and restores the previous title", async () => {
    const user = userEvent.setup()
    renderNotFound("/no-such-page")
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument()

    await user.click(screen.getByRole("link", { name: "Search chats" }))

    expect(await screen.findByTestId("search-stub")).toBeInTheDocument()
    expect(document.title).toBe("OpenChat")
  })

  it("renders the German copy and title", async () => {
    renderNotFound("/no-such-page", "de")

    expect(
      await screen.findByRole("heading", { name: "Seite nicht gefunden", level: 1 }),
    ).toBeInTheDocument()
    expect(
      screen.getByText("Die Seite /no-such-page existiert nicht oder wurde verschoben."),
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Neuen Chat starten" })).toHaveAttribute("href", "/")
    expect(screen.getByRole("link", { name: "Chats durchsuchen" })).toHaveAttribute("href", "/search")
    expect(document.title).toBe("Seite nicht gefunden")
  })

  it("bounds the echoed path by code points with an ellipsis cut", () => {
    expect(boundedNotFoundPath("/no-such-page")).toBe("/no-such-page")
    const exact = `/${"x".repeat(79)}`
    expect([...exact]).toHaveLength(80)
    expect(boundedNotFoundPath(exact)).toBe(exact)

    const long = `/${"x".repeat(200)}`
    const bounded = boundedNotFoundPath(long)
    expect([...bounded]).toHaveLength(81)
    expect(bounded.endsWith("…")).toBe(true)
    expect(bounded).not.toContain("x".repeat(81))

    // Astral characters count as one code point, never a split surrogate.
    const emoji = boundedNotFoundPath(`/${"🙂".repeat(100)}`)
    expect([...emoji]).toHaveLength(81)
    expect(emoji.endsWith("…")).toBe(true)
  })

  it("echoes a markup-shaped path as inert text and bounds a long path in the view", () => {
    const view = renderNotFound("/<script>alert(1)</script>")
    const description = screen.getByText(/does not exist or has moved/)
    expect(description).toHaveTextContent("/<script>alert(1)</script>")
    expect(view.container.querySelector("script")).toBeNull()
    view.unmount()

    renderNotFound(`/${"y".repeat(200)}`)
    const bounded = screen.getByText(/does not exist or has moved/)
    expect(bounded.textContent).not.toContain("y".repeat(81))
    expect(bounded.textContent).toContain("…")
  })
})

describe("not-found routing in App (MV-06)", () => {
  it("authenticated unknown path renders the view inside the mounted shell, URL unchanged", async () => {
    renderApp("/no-such-page")

    const heading = await screen.findByRole("heading", { name: "Page not found", level: 1 })
    // The description echoes the requested pathname: proof the URL was not
    // silently redirected to `/`.
    expect(
      screen.getByText("The page /no-such-page does not exist or has moved."),
    ).toBeInTheDocument()
    // Shell stays mounted around the catch-all.
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
    expect(screen.getByTestId("app-drawer")).toBeInTheDocument()
    expect(screen.getByTestId("not-found")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Start a new chat" })).toHaveAttribute("href", "/")
    expect(screen.getByRole("link", { name: "Search chats" })).toHaveAttribute("href", "/search")

    await waitFor(() => expect(heading).toHaveFocus())
    expect(document.title).toBe("Page not found")
  })

  it("unknown /settings/* still redirects to the settings overview, not the not-found view", async () => {
    renderApp("/settings/bogus")

    expect(await screen.findByTestId("server-status")).toBeInTheDocument()
    expect(screen.queryByTestId("not-found")).not.toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Page not found" })).not.toBeInTheDocument()
    await waitFor(() => expect(document.title).not.toBe("Page not found"))
  })

  it("unauthenticated unknown path round-trips through login back to the not-found view", async () => {
    const user = userEvent.setup()
    mocks.auth.status = "unauthenticated"
    renderApp("/no-such-page?from=roundtrip#part")

    // ProtectedShell diverted to the login form (from-state preserved).
    expect(await screen.findByTestId("login-email")).toBeInTheDocument()
    expect(screen.queryByTestId("not-found")).not.toBeInTheDocument()

    await user.type(screen.getByTestId("login-email"), "owner@localhost")
    await user.type(screen.getByTestId("login-password"), "test-password")
    await user.click(screen.getByTestId("login-submit"))

    const heading = await screen.findByRole("heading", { name: "Page not found", level: 1 })
    expect(heading).toBeInTheDocument()
    // Landed back on the originally requested path (pathname only in the
    // explanation; search/hash survive the round trip but are not echoed).
    expect(
      screen.getByText("The page /no-such-page does not exist or has moved."),
    ).toBeInTheDocument()
    expect(screen.getByTestId("app-bar")).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe("Page not found"))
    // Mount focus lands on the h1 after the login round trip as well.
    await waitFor(() => expect(heading).toHaveFocus())
  })
})

describe("not-found copy island (#165, #261)", () => {
  const bounded = `/${"x".repeat(79)}…`

  it("computes exact host seats for short and worst-case en/de copy", () => {
    const enShort = "The page /no-such-page does not exist or has moved."
    const deShort = "Die Seite /no-such-page existiert nicht oder wurde verschoben."
    const enWorst = `The page ${bounded} does not exist or has moved.`
    const deWorst = `Die Seite ${bounded} existiert nicht oder wurde verschoben.`
    expect(notFoundCopySeat("Page not found", enShort)).toBe(89)
    expect(notFoundCopySeat("Seite nicht gefunden", deShort)).toBe(142)
    expect(notFoundCopySeat("Page not found", enWorst)).toBe(129)
    expect(notFoundCopySeat("Seite nicht gefunden", deWorst)).toBe(182)
    // Regression (wave-6 review): under the resolved system-ui (DejaVu Sans
    // Bold) the host need at 320 px is 122 pt short / 162 pt worst-case for
    // de; the formula seats must cover the measured host wrap, not only the
    // Rune shaper's Inter metrics.
    expect(notFoundCopySeat("Seite nicht gefunden", deShort)).toBeGreaterThanOrEqual(122)
    expect(notFoundCopySeat("Seite nicht gefunden", deWorst)).toBeGreaterThanOrEqual(162)
    // de title wraps to 2 lines at 15 conservative columns (66+16+20=102).
    expect(notFoundCopySeat("Seite nicht gefunden", "x")).toBe(102)
    expect(notFoundCopySeat("Page not found", "x".repeat(4_000))).toBe(320)
  })

  it("passes strict title/body/seat props while keeping host semantics and bounded path", async () => {
    const long = `/${"y".repeat(200)}`
    renderNotFound(long)

    const heading = screen.getByRole("heading", { name: "Page not found", level: 1 })
    const description = screen.getByText(/does not exist or has moved/)
    const seat = 129
    const bodyText = `The page /${"y".repeat(79)}… does not exist or has moved.`

    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(heading).toHaveClass("text-2xl", "font-semibold", "outline-none")
    expect(description.tagName).toBe("P")
    expect(description).toHaveClass("max-w-full", "break-all", "text-sm", "text-muted")
    expect(description).toHaveTextContent(bodyText)
    await waitFor(() => expect(heading).toHaveFocus())

    // Only h1 + p sit inside the relative seated overlay; both Links stay
    // React/DOM outside it and remain clickable.
    const overlay = heading.parentElement!
    expect(overlay).toHaveClass("relative")
    expect(overlay).toHaveStyle({ "--not-found-copy-seat": `${seat}px` })
    expect(overlay.getAttribute("style")).toContain(`--not-found-copy-seat: ${seat}px`)
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-not-found-copy"]'))
      .toHaveClass("h-[var(--not-found-copy-seat)]", "w-full")
    expect(overlay.querySelector('[data-testid="rune-surface"]')).not.toBeNull()

    const link = screen.getByRole("link", { name: "Start a new chat" })
    expect(overlay.contains(link)).toBe(false)
    expect(link).toHaveClass("btn", "btn-primary", "min-h-[44px]")

    expect(seen).toEqual([
      { island: "openchat-not-found-copy", props: { titleText: "Page not found", bodyText, seat } },
    ])
    expect(document.title).toBe("Page not found")
  })

  it("passes German title/body and seat to the island", () => {
    renderNotFound("/<script>alert(1)</script>", "de")
    const bodyText = "Die Seite /<script>alert(1)</script> existiert nicht oder wurde verschoben."
    expect(screen.getByRole("heading", { name: "Seite nicht gefunden", level: 1 })).toBeInTheDocument()
    expect(screen.getByText(bodyText)).toBeInTheDocument()
    expect(seen).toEqual([{
      island: "openchat-not-found-copy",
      props: { titleText: "Seite nicht gefunden", bodyText, seat: 142 },
    }])
  })
})
