import type { ArtifactResponse } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ImagesPage } from "../src/artifacts/ImagesPage"
import { LibraryPage } from "../src/artifacts/LibraryPage"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import {
  IMAGES_FOCUS_KEY,
  IMAGES_SCROLL_KEY,
  LIBRARY_FOCUS_KEY,
  LIBRARY_SCROLL_KEY,
} from "../src/artifacts/scrollRestore"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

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
const pdfDoc = () =>
  artifact({ id: "2".repeat(64), title: "Report", mime: "application/pdf" })
const pngImage = () =>
  artifact({ id: "3".repeat(64), title: "Chart", mime: "image/png" })
const binFile = () =>
  artifact({ id: "4".repeat(64), title: "Data dump", mime: "application/octet-stream" })
const untrustedImage = () =>
  artifact({
    id: "5".repeat(64),
    title: "Hotlinked chart",
    mime: "image/png",
    url: "https://cdn.example.net/chart.png",
  })

function infoDefaults() {
  mocks.api.info.mockResolvedValue({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    apps: { available: false },
    // The fixture URLs are minted on this origin; the provider pins the
    // seats to it (F1: a missing pin now fails closed everywhere).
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

describe("library page", () => {
  it("renders documents, gallery and files sections from the one artifacts read", async () => {
    mocks.api.artifacts.mockResolvedValue([htmlDoc(), pdfDoc(), pngImage(), binFile(), untrustedImage()])
    providers("/library", <LibraryPage />)

    expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeVisible()
    const documents = screen.getByTestId("library-documents")
    expect(screen.getByRole("heading", { name: "Documents" })).toBeInTheDocument()
    expect(within(documents).getAllByTestId("library-document-item")).toHaveLength(2)
    const firstDocument = within(documents).getAllByTestId("library-document-item")[0] as HTMLElement
    expect(firstDocument).toHaveAttribute("href", `/artifacts/${htmlDoc().id}`)
    // Row name carries title + size/date metadata; visible title/meta restored.
    expect(firstDocument.getAttribute("aria-label")).toContain("Open Calculator")
    expect(firstDocument.getAttribute("aria-label")).toContain("4kB")
    expect(firstDocument.getAttribute("aria-label")).toContain("Nov")
    expect(within(firstDocument).getByTestId("artifact-title")).toHaveTextContent("Calculator")
    expect(within(firstDocument).getByTestId("artifact-meta")).toHaveTextContent("4kB")
    expect(within(firstDocument).getByTestId("artifact-meta")).toHaveTextContent("Nov")
    expect(screen.getByTestId("artifact-gallery")).toBeInTheDocument()
    expect(screen.getAllByTestId("artifact-gallery-item")).toHaveLength(1)
    expect(screen.getByTestId("library-view-all-images")).toHaveAttribute("href", "/images")
    expect(screen.getByTestId("library-view-all-images")).toHaveClass("min-h-[44px]")
    expect(screen.getByTestId("library-view-all-images")).not.toHaveClass("link-primary")
    const files = screen.getByTestId("library-files")
    expect(screen.getByRole("heading", { name: "Files" })).toBeInTheDocument()
    expect(within(files).getAllByTestId("library-file-item")).toHaveLength(2)
  })

  it("omits sections with zero items instead of placeholder headings", async () => {
    mocks.api.artifacts.mockResolvedValue([htmlDoc()])
    providers("/library", <LibraryPage />)

    expect(await screen.findByTestId("library-document-item")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-gallery")).toBeNull()
    expect(screen.queryByTestId("library-files")).toBeNull()
    expect(screen.queryByRole("heading", { name: "Files" })).toBeNull()
  })

  it("shows the loading skeleton while the read is in flight", async () => {
    let release!: (value: ArtifactResponse[]) => void
    mocks.api.artifacts.mockReturnValue(
      new Promise<ArtifactResponse[]>((resolve) => (release = resolve)),
    )
    providers("/library", <LibraryPage />)

    expect(await screen.findByTestId("library-loading")).toBeInTheDocument()
    // Exactly one polite surface announces loading: the park status region.
    expect(screen.getAllByRole("status")).toHaveLength(1)
    expect(screen.getByTestId("library-status")).toHaveTextContent("Loading library…")
    expect(screen.getByTestId("library-loading")).toHaveAttribute("aria-hidden", "true")
    expect(screen.getByTestId("library-scroll")).toHaveAttribute("aria-busy", "true")
    await act(async () => release([htmlDoc()]))
    expect(await screen.findByTestId("library-document-item")).toBeInTheDocument()
  })

  it("settles retry focus back to the button on repeated failure, then to the heading", async () => {
    const user = userEvent.setup()
    mocks.api.artifacts
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([htmlDoc()])
    providers("/library", <LibraryPage />)

    expect(await screen.findByText("Library could not be loaded.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
    expect(screen.getByTestId("library-retry")).toHaveClass("min-h-11", "lg:min-h-0")
    await user.click(screen.getByTestId("library-retry"))
    const retryAgain = await screen.findByTestId("library-retry")
    await waitFor(() => expect(retryAgain).toHaveFocus())
    await user.click(retryAgain)

    expect(await screen.findByTestId("library-document-item")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "Library" })).toHaveFocus()
  })

  it("shows the empty state with its primary action to a new chat", async () => {
    mocks.api.artifacts.mockResolvedValue([])
    providers("/library", <LibraryPage />)

    const empty = await screen.findByTestId("library-empty")
    expect(empty).toHaveTextContent("No library items yet")
    expect(screen.getByTestId("library-empty-action")).toHaveAttribute("href", "/")
    expect(screen.getByTestId("library-empty-action")).toHaveTextContent("Start a new chat")
  })

  it("saves the container scroll and restores it on remount (viewer round trip)", async () => {
    mocks.api.artifacts.mockResolvedValue([htmlDoc(), pdfDoc(), pngImage(), binFile()])
    const first = providers("/library", <LibraryPage />)
    await screen.findAllByTestId("library-document-item")

    const scroller = screen.getByTestId("library-scroll")
    scroller.scrollTop = 140
    fireEvent.scroll(scroller)
    expect(window.sessionStorage.getItem(LIBRARY_SCROLL_KEY)).toBe("140")
    first.unmount()

    providers("/library", <LibraryPage />)
    await screen.findAllByTestId("library-document-item")
    await waitFor(() => expect(screen.getByTestId("library-scroll").scrollTop).toBe(140))
  })

  it("focuses the heading on a fresh direct arrival", async () => {
    providers("/library", <LibraryPage />)
    const heading = await screen.findByRole("heading", { level: 1, name: "Library" })
    await waitFor(() => expect(heading).toHaveFocus())
    await screen.findByTestId("library-document-item")
  })

  it("refocuses the opener row and restores scroll on viewer return", async () => {
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "140")
    window.sessionStorage.setItem(LIBRARY_FOCUS_KEY, htmlDoc().id)
    providers("/library", <LibraryPage />)
    const items = await screen.findAllByTestId("library-document-item")
    await waitFor(() => expect(items[0]).toHaveFocus())
    await waitFor(() => expect(screen.getByTestId("library-scroll").scrollTop).toBe(140))
  })

  it("falls back to the heading (no jump to top) when scroll restores without an opener", async () => {
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "140")
    providers("/library", <LibraryPage />)
    await screen.findAllByTestId("library-document-item")
    const heading = screen.getByRole("heading", { level: 1, name: "Library" })
    await waitFor(() => expect(heading).toHaveFocus())
    await waitFor(() => expect(screen.getByTestId("library-scroll").scrollTop).toBe(140))
  })
})

describe("images page", () => {
  it("renders only trusted thumbnails with a stable aspect box, no gallery h2", async () => {
    mocks.api.artifacts.mockResolvedValue([htmlDoc(), pngImage(), untrustedImage()])
    providers("/images", <ImagesPage />)

    expect(await screen.findByRole("heading", { level: 1, name: "Images" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { name: "Image gallery" })).toBeNull()
    const items = screen.getAllByTestId("artifact-gallery-item")
    expect(items).toHaveLength(1)
    expect(items[0]).toHaveAttribute("href", `/artifacts/${pngImage().id}`)
    const thumb = screen.getByTestId("artifact-gallery-image")
    expect(thumb.className).toContain("aspect-[4/3]")
    expect(thumb.className).toContain("object-cover")
    expect(thumb).toHaveAttribute("loading", "lazy")
    expect(screen.getByTestId("images-back-to-library")).toHaveAttribute("href", "/library")
    expect(screen.getByTestId("images-back-to-library")).toHaveClass("min-h-[44px]")
  })

  it("shows the empty state with its primary action back to the library", async () => {
    mocks.api.artifacts.mockResolvedValue([htmlDoc()])
    providers("/images", <ImagesPage />)

    const empty = await screen.findByTestId("images-empty")
    expect(empty).toHaveTextContent("No images yet")
    expect(screen.getByTestId("images-empty-action")).toHaveAttribute("href", "/library")
    expect(screen.getByTestId("images-empty-action")).toHaveTextContent("Back to library")
    expect(screen.queryByTestId("artifact-gallery")).toBeNull()
  })

  it("shows the grid loading skeleton while the read is in flight", async () => {
    let release!: (value: ArtifactResponse[]) => void
    mocks.api.artifacts.mockReturnValue(
      new Promise<ArtifactResponse[]>((resolve) => (release = resolve)),
    )
    providers("/images", <ImagesPage />)

    expect(await screen.findByTestId("images-loading")).toBeInTheDocument()
    expect(screen.getAllByRole("status")).toHaveLength(1)
    expect(screen.getByTestId("images-status")).toHaveTextContent("Loading images…")
    expect(screen.getByTestId("images-loading")).toHaveAttribute("aria-hidden", "true")
    expect(screen.getByTestId("images-scroll")).toHaveAttribute("aria-busy", "true")
    await act(async () => release([pngImage()]))
    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
  })

  it("reports a failed read, retries it and settles focus to the heading", async () => {
    const user = userEvent.setup()
    mocks.api.artifacts
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce([pngImage()])
    providers("/images", <ImagesPage />)

    expect(await screen.findByText("Images could not be loaded.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
    await user.click(screen.getByTestId("images-retry"))

    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "Images" })).toHaveFocus()
  })

  it("renders the German copy", async () => {
    mocks.api.artifacts.mockResolvedValue([])
    providers("/images", <ImagesPage />, "de")

    expect(await screen.findByRole("heading", { level: 1, name: "Bilder" })).toBeInTheDocument()
    expect(screen.getByTestId("images-empty")).toHaveTextContent("Noch keine Bilder")
  })

  it("refocuses the opener tile and restores scroll on viewer return", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage()])
    window.sessionStorage.setItem(IMAGES_SCROLL_KEY, "120")
    window.sessionStorage.setItem(IMAGES_FOCUS_KEY, pngImage().id)
    providers("/images", <ImagesPage />)
    const item = await screen.findByTestId("artifact-gallery-item")
    await waitFor(() => expect(item).toHaveFocus())
    await waitFor(() => expect(screen.getByTestId("images-scroll").scrollTop).toBe(120))
  })

  it("focuses the heading on a fresh direct arrival", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage()])
    providers("/images", <ImagesPage />)
    const heading = await screen.findByRole("heading", { level: 1, name: "Images" })
    await waitFor(() => expect(heading).toHaveFocus())
    await screen.findByTestId("artifact-gallery-item")
  })
})
