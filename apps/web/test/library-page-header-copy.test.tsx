import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LibraryPage } from "../src/artifacts/LibraryPage"
import {
  LIBRARY_FOCUS_KEY,
  LIBRARY_SCROLL_KEY,
} from "../src/artifacts/scrollRestore"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { ThemeProvider } from "../src/theme/provider"
import {
  LIBRARY_PAGE_HEADER_COPY_MAX_SEAT,
  LIBRARY_PAGE_HEADER_COPY_MIN_SEAT,
  libraryPageHeaderCopySeat,
} from "../src/artifacts/LibraryPage"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const serialized = JSON.stringify(entry)
    if (!harness.seen.some((prev) => JSON.stringify(prev) === serialized)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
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
    artifacts: vi.fn(),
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

function artifact(overrides: Partial<{ id: string; title: string; mime: string }> = {}) {
  const id = overrides.id ?? "1".repeat(64)
  return {
    id,
    title: overrides.title ?? "Calculator",
    mime: overrides.mime ?? "text/html",
    bytes: 4096,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: `https://artifacts.example.test/a/${id}?exp=1763488800&sig=${SIG}`,
    expiresAt: "2026-11-18T13:00:00.000Z",
  }
}

const EN = {
  heading: "Library",
  description: "Everything your agent has written: documents, images and files.",
  seat: 112,
}
const DE = {
  heading: "Bibliothek",
  description: "Alles, was dein Agent geschrieben hat: Dokumente, Bilder und Dateien.",
  seat: 112,
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderPage(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter initialEntries={["/library"]}>
          <SurfaceProvider>
            <LibraryPage />
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-library-page-header-copy")
}

function copyOverlay() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 1 })
  return heading.parentElement!.querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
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
  mocks.api.info.mockResolvedValue({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    apps: { available: false },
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
  mocks.api.artifacts.mockResolvedValue([artifact()])
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("library page header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 28*h + 4 + 20*d at 16 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(7)
    expect([...EN.description].length).toBe(63)
    expect([...DE.heading].length).toBe(10)
    expect([...DE.description].length).toBe(69)
    expect(libraryPageHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(libraryPageHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 28 + 4 + 20 = 52 pt, equal to the defensive floor.
    expect(LIBRARY_PAGE_HEADER_COPY_MIN_SEAT).toBe(52)
    expect(libraryPageHeaderCopySeat("x", "y")).toBe(52)
    expect(libraryPageHeaderCopySeat("", "")).toBe(52)
    expect(libraryPageHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(232)
    expect(libraryPageHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(libraryPageHeaderCopySeat("x".repeat(16 * 7), "y")).toBe(220)
    expect(libraryPageHeaderCopySeat("x".repeat(16 * 8), "y")).toBeNull()
    expect(LIBRARY_PAGE_HEADER_COPY_MAX_SEAT).toBe(240)
    expect(libraryPageHeaderCopySeat("界".repeat(400), "y")).toBeNull()
  })

  it("passes strict en props and keeps the host frame, live region, rows and dual-ref heading", async () => {
    const user = userEvent.setup()
    renderPage("en")

    const column = screen.getByTestId("library-scroll").firstElementChild as HTMLElement
    expect(column).toHaveClass("mx-auto", "flex", "w-full", "max-w-[768px]", "flex-col", "gap-5", "px-4", "py-6")
    const heading = within(column).getByRole("heading", { name: EN.heading, level: 1 })
    expect(heading).toHaveClass("text-lg", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass("text-sm", "text-muted", "break-words")

    // Only the h1 + p copy block sits inside the seated overlay.
    const header = heading.parentElement!
    expect(header.tagName).toBe("HEADER")
    expect(header).toHaveClass("relative", "flex", "flex-col", "gap-1", "min-h-[var(--library-page-header-copy-seat)]")
    expect(header.style.getPropertyValue("--library-page-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = header.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--library-page-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-library-page-header-copy"]'))
      .toHaveClass("h-[var(--library-page-header-copy-seat)]", "w-full")

    const status = screen.getByTestId("library-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(screen.getAllByRole("status")).toHaveLength(1)
    const row = await screen.findByTestId("library-document-item")
    expect(row).toHaveAttribute("href", `/artifacts/${artifact().id}`)
    for (const element of [status, row]) {
      expect(header.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-library-page-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])

    // Programmatic arrival focus lands on the host h1 under the canvas.
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    await user.keyboard("{Tab}")
    expect(heading).not.toHaveFocus()
  })

  it("passes German props with the exact 112 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderPage("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    const heading = screen.getByRole("heading", { name: DE.heading, level: 1 })
    expect(heading).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(heading.parentElement!.style.getPropertyValue("--library-page-header-copy-seat"))
      .toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-library-page-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("keeps the failed-load alert and retry focus flow outside the overlay", async () => {
    const user = userEvent.setup()
    mocks.api.artifacts
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([artifact()])
    renderPage("en")

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Library could not be loaded.")
    let overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    expect(overlay.contains(screen.getByTestId("library-retry"))).toBe(false)

    await user.click(screen.getByTestId("library-retry"))
    const retryAgain = await screen.findByTestId("library-retry")
    await waitFor(() => expect(retryAgain).toHaveFocus())
    overlay = copyOverlay()
    expect(overlay.contains(retryAgain)).toBe(false)
    await user.click(retryAgain)

    expect(await screen.findByTestId("library-document-item")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: EN.heading, level: 1 })).toHaveFocus()
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-library-page-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps scroll and opener focus restoration on the host heading / rows", async () => {
    mocks.api.artifacts.mockResolvedValue([artifact()])
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "140")
    window.sessionStorage.setItem(LIBRARY_FOCUS_KEY, artifact().id)
    renderPage("en")

    const row = await screen.findByTestId("library-document-item")
    await waitFor(() => expect(row).toHaveFocus())
    await waitFor(() => expect(screen.getByTestId("library-scroll").scrollTop).toBe(140))
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-library-page-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "library.description": oversized } })
    try {
      expect(libraryPageHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderPage("en")
      const heading = screen.getByRole("heading", { name: EN.heading, level: 1 })
      expect(heading).toBeVisible()
      expect(heading.parentElement).toHaveClass("flex", "flex-col", "gap-1")
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("library-document-item")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "library.description": EN.description } })
    }
  })

  it("keeps library empty state copy and links outside the header overlay", async () => {
    mocks.api.artifacts.mockResolvedValue([])
    renderPage("en")

    const empty = await screen.findByTestId("library-empty")
    const overlay = copyOverlay()
    expect(overlay.contains(empty)).toBe(false)
    expect(overlay.contains(screen.getByTestId("library-empty-action"))).toBe(false)
    expect(screen.getByTestId("library-empty-action")).toHaveAttribute("href", "/")
    cleanup()
  })
})
