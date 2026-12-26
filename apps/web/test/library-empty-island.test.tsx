import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImagesPage } from "../src/artifacts/ImagesPage"
import { LibraryEmpty, libraryEmptySeat } from "../src/artifacts/LibraryStates"
import { LibraryPage } from "../src/artifacts/LibraryPage"
import { I18nProvider } from "../src/i18n/provider"
import { RuneSurface } from "../src/rune/RuneSurface"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { ThemeProvider } from "../src/theme/provider"

// jsdom has no wasm: record the island contract while the React h2/p, children
// button and links keep the accessible/visible presentation. Rust tests cover
// the actual Rune visuals.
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
    artifacts: vi.fn(),
  },
  auth: {
    status: "authenticated" as string,
    user: "owner",
    signIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  },
  createSession: vi.fn(async () => ({ id: "ses_new", title: "", directory: "", created: 0, updated: 0, pinned: false, archived: false, paused: false })),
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

const untrustedImage = {
  id: "5".repeat(64),
  title: "Hotlinked chart",
  mime: "image/png",
  bytes: 4096,
  createdAt: "2026-11-18T12:00:00.000Z",
  url: "https://cdn.example.net/chart.png",
  expiresAt: "2026-11-18T13:00:00.000Z",
}

// Real en/de strings from `i18n/messages/artifacts.ts` and `locales/de/messages.po`.
const COPY = {
  libraryEn: {
    title: "No library items yet",
    body: "An item appears here once the agent writes one.",
    seat: 64,
  },
  libraryDe: {
    title: "Noch keine Bibliothekseinträge",
    body: "Ein Eintrag erscheint hier, sobald der Agent einen schreibt.",
    seat: 104,
  },
  imagesEn: {
    title: "No images yet",
    body: "An image appears here once the agent writes one.",
    seat: 64,
  },
  imagesDe: {
    title: "Noch keine Bilder",
    body: "Ein Bild erscheint hier, sobald der Agent eines schreibt.",
    seat: 84,
  },
  imagesUntrustedEn: {
    title: "No trusted images to show",
    body: "Images are listed under Files in the Library when their signed link cannot be verified.",
    seat: 124,
  },
  imagesUntrustedDe: {
    title: "Keine vertrauenswürdigen Bilder",
    body: "Bilder werden unter „Dateien“ in der Bibliothek aufgeführt, wenn ihr signierter Link nicht überprüft werden kann.",
    seat: 144,
  },
}

function providers(entry: string, children: ReactNode, locale: "en" | "de" = "en") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter initialEntries={[entry]}>
          <SurfaceProvider>{children}</SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  seen.length = 0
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
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

/** `LibraryPage` also mounts its own header island; only assert this slice's props. */
function emptyCopy() {
  return seen.filter((entry) => entry.island === "openchat-library-empty-copy")
}

describe("library empty copy island (#165, #261)", () => {
  it("computes exact host seats for the real en/de strings of both call sites", () => {
    for (const [name, { title, body, seat }] of Object.entries(COPY)) {
      expect(libraryEmptySeat(title, body), name).toBe(seat)
    }
    expect(libraryEmptySeat("x", "y")).toBe(44)
    expect(libraryEmptySeat("x".repeat(4_000), "y".repeat(4_000))).toBe(200)
  })

  it("passes strict props and keeps host testid, h2/p fallback and a clickable children button", () => {
    const onClick = vi.fn()
    render(
      <I18nProvider initialLocale="en">
        <LibraryEmpty testId="library-empty" title={COPY.libraryEn.title} body={COPY.libraryEn.body}>
          <button type="button" data-testid="library-empty-action" onClick={onClick}>
            Start a new chat
          </button>
        </LibraryEmpty>
      </I18nProvider>,
    )

    const section = screen.getByTestId("library-empty")
    expect(section.tagName).toBe("SECTION")
    expect(section).toHaveClass("rounded-card", "border", "border-subtle", "bg-surface", "p-5")
    const heading = screen.getByRole("heading", { level: 2, name: COPY.libraryEn.title })
    const paragraph = screen.getByText(COPY.libraryEn.body)
    expect(heading.tagName).toBe("H2")
    expect(heading).toHaveClass("text-sm", "font-semibold")
    expect(paragraph.tagName).toBe("P")
    expect(paragraph).toHaveClass("mt-1", "text-sm", "text-muted")

    // Overlay covers only the title + body block, not the children area.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative")
    expect(copyBox.getAttribute("style")).toContain("--library-empty-seat: 64px")
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(overlay?.querySelector('[data-rune-island="openchat-library-empty-copy"]'))
      .toHaveClass("h-[var(--library-empty-seat)]", "w-full")
    expect(copyBox.querySelector('[data-testid="rune-surface"]')).not.toBeNull()

    const button = screen.getByRole("button", { name: "Start a new chat" })
    expect(copyBox.contains(button)).toBe(false)
    expect(button.parentElement).toHaveClass("mt-3")
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledTimes(1)

    expect(emptyCopy()).toEqual([{
      island: "openchat-library-empty-copy",
      props: {
        titleText: COPY.libraryEn.title,
        bodyText: COPY.libraryEn.body,
        seat: 64,
      },
    }])
  })

  it("passes real localized props from LibraryPage and ImagesPage (en/de + untrusted)", async () => {
    mocks.api.artifacts.mockResolvedValue([])
    providers("/library", <LibraryPage />, "de")
    const libraryEmpty = await screen.findByTestId("library-empty")
    expect(within(libraryEmpty).getByRole("heading", { level: 2, name: COPY.libraryDe.title })).toBeInTheDocument()
    expect(within(libraryEmpty).getByText(COPY.libraryDe.body)).toBeInTheDocument()
    expect(screen.getByTestId("library-empty-action")).toHaveAttribute("href", "/")
    expect(screen.getByTestId("library-empty-action")).toHaveTextContent("Neuen Chat starten")
    expect(emptyCopy()).toEqual([{
      island: "openchat-library-empty-copy",
      props: { titleText: COPY.libraryDe.title, bodyText: COPY.libraryDe.body, seat: 104 },
    }])
    cleanup()
    seen.length = 0

    mocks.api.artifacts.mockResolvedValue([untrustedImage])
    providers("/images", <ImagesPage />, "en")
    const imagesEmpty = await screen.findByTestId("images-empty")
    expect(within(imagesEmpty).getByRole("heading", { level: 2, name: COPY.imagesUntrustedEn.title })).toBeInTheDocument()
    expect(within(imagesEmpty).getByText(COPY.imagesUntrustedEn.body)).toBeInTheDocument()
    expect(screen.getByTestId("images-empty-action")).toHaveAttribute("href", "/library")
    expect(screen.getByTestId("images-empty-action")).toHaveTextContent("Back to library")
    expect(emptyCopy()).toEqual([{
      island: "openchat-library-empty-copy",
      props: {
        titleText: COPY.imagesUntrustedEn.title,
        bodyText: COPY.imagesUntrustedEn.body,
        seat: 124,
      },
    }])
    cleanup()
    seen.length = 0

    mocks.api.artifacts.mockResolvedValue([])
    providers("/images", <ImagesPage />, "de")
    const plainEmpty = await screen.findByTestId("images-empty")
    expect(within(plainEmpty).getByRole("heading", { level: 2, name: COPY.imagesDe.title })).toBeInTheDocument()
    expect(within(plainEmpty).getByText(COPY.imagesDe.body)).toBeInTheDocument()
    // The host action link stays host DOM outside the overlay.
    const link = screen.getByTestId("images-empty-action")
    expect(plainEmpty.querySelector('[aria-hidden="true"]')?.contains(link)).toBe(false)
    await waitFor(() => expect(emptyCopy()).toEqual([{
      island: "openchat-library-empty-copy",
      props: { titleText: COPY.imagesDe.title, bodyText: COPY.imagesDe.body, seat: 84 },
    }]))
  })
})
