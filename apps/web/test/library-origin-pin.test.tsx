import type { ArtifactResponse } from "@openchat/contracts"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactViewer } from "../src/artifacts/ArtifactViewer"
import { ImagesPage } from "../src/artifacts/ImagesPage"
import { LibraryPage } from "../src/artifacts/LibraryPage"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

/**
 * Production wiring of the `/api/info` artifact-origin pin (#104), split
 * from `library-pages.test.tsx` to hold the file-length gate: the pin
 * travels SurfaceProvider (/api/info) -> seat -> partition/gallery.
 */

const mocks = vi.hoisted(() => ({
  api: {
    info: vi.fn(),
    artifacts: vi.fn(),
    artifact: vi.fn(),
    artifactDownload: vi.fn(async () => new Blob(["x"])),
  },
}))

vi.mock("../src/api/client", () => ({
  ApiError: class ApiError extends Error {
    status?: number
    code?: string
  },
  api: mocks.api,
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

const pngImage = () =>
  artifact({ id: "3".repeat(64), title: "Chart", mime: "image/png" })
const foreignSignedImage = () =>
  artifact({
    id: "6".repeat(64),
    title: "Foreign signed chart",
    mime: "image/png",
    // Well-formed signed shape (right id/exp/sig form), wrong origin.
    url: `https://cdn.example.net/a/${"6".repeat(64)}?exp=1763488800&sig=${SIG}`,
  })

function pinnedInfoValue() {
  return {
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
    code: { configured: false, expectedVersion: "2" },
    apps: { available: false },
    artifacts: { available: true, origin: "https://artifacts.example.test" },
  }
}

function mockPinnedInfo() {
  mocks.api.info.mockResolvedValue(pinnedInfoValue())
}

/** Holds `/api/info` pending until `release()` — the pre-settle pin state (A2/A4). */
function mockPendingInfo() {
  let release!: (value: ReturnType<typeof pinnedInfoValue>) => void
  mocks.api.info.mockReturnValue(
    new Promise<ReturnType<typeof pinnedInfoValue>>((resolve) => (release = resolve)),
  )
  return { release: (value: ReturnType<typeof pinnedInfoValue>) => release(value) }
}

function renderPinned(
  entry: string,
  children: ReactNode,
  setup: () => void = mockPinnedInfo,
) {
  setup()
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[entry]}>
          <SurfaceProvider>{children}</SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function renderPinnedViewer(
  meta: ArtifactResponse,
  viewerProps: { loadTimeoutMs?: number; handshakeGraceMs?: number } = {},
  setup: () => void = mockPinnedInfo,
) {
  setup()
  mocks.api.artifact.mockResolvedValue(meta)
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[`/artifacts/${meta.id}`]}>
          <SurfaceProvider>
            <Routes>
              <Route path="/artifacts/:id" element={<ArtifactViewer {...viewerProps} />} />
            </Routes>
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

const htmlDoc = (url: string) =>
  artifact({
    id: "1".repeat(64),
    title: "Calculator",
    mime: "text/html",
    url,
    expiresAt: "2099-01-01T00:00:00.000Z",
  })

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  mocks.api.info.mockReset()
  mocks.api.artifacts.mockReset()
  mocks.api.artifact.mockReset()
})

describe("artifact origin pin from /api/info (#104)", () => {
  it("sends a foreign-origin signed-shaped image to files, keeps the pinned one in the gallery", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage(), foreignSignedImage()])
    renderPinned("/library", <LibraryPage />)

    expect(await screen.findByTestId("artifact-gallery")).toBeInTheDocument()
    expect(screen.getAllByTestId("artifact-gallery-item")).toHaveLength(1)
    expect(screen.getByTestId("artifact-gallery-item")).toHaveAttribute(
      "href",
      `/artifacts/${pngImage().id}`,
    )
    const files = screen.getByTestId("library-files")
    expect(within(files).getAllByTestId("library-file-item")).toHaveLength(1)
    expect(files).toHaveTextContent("Foreign signed chart")
  })

  it("shows the truthful untrusted-empty variant on /images when the only image is foreign-origin (A4)", async () => {
    mocks.api.artifacts.mockResolvedValue([foreignSignedImage()])
    renderPinned("/images", <ImagesPage />)

    const empty = await screen.findByTestId("images-empty")
    // Image artifacts exist but none passed the pin: say so, and point at
    // the Files bucket where they remain listed — never "No images yet".
    expect(empty).toHaveTextContent("No trusted images to show")
    expect(empty).toHaveTextContent("listed under Files in the Library")
    expect(screen.queryByText("No images yet")).not.toBeInTheDocument()
    expect(screen.getByTestId("images-empty-action")).toHaveAttribute("href", "/library")
    expect(screen.queryByTestId("artifact-gallery")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-gallery-item")).not.toBeInTheDocument()
  })

  it("keeps the plain empty copy on /images while the pin is still pending (A4)", async () => {
    // Info never answers: the foreign image cannot be *claimed* unverified
    // yet — pending keeps the original copy (no false statement).
    mocks.api.artifacts.mockResolvedValue([foreignSignedImage()])
    renderPinned("/images", <ImagesPage />, mockPendingInfo)

    const empty = await screen.findByTestId("images-empty")
    expect(empty).toHaveTextContent("No images yet")
    expect(screen.queryByText("No trusted images to show")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-gallery-item")).not.toBeInTheDocument()
  })

  it("fails closed on /library when an older BFF omits artifacts.origin entirely (F2)", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage(), foreignSignedImage()])
    renderPinned("/library", <LibraryPage />, () =>
      mocks.api.info.mockResolvedValue({
        ...pinnedInfoValue(),
        artifacts: { available: true },
      }),
    )

    // No origin field -> pin null -> even the correctly-shaped image is
    // untrusted: everything stays in Files, nothing reaches the gallery.
    expect(await screen.findByTestId("library-files")).toBeInTheDocument()
    expect(screen.getAllByTestId("library-file-item")).toHaveLength(2)
    expect(screen.queryByTestId("artifact-gallery")).not.toBeInTheDocument()
  })

  it("frames a pinned-origin HTML artifact in the viewer, but never a foreign signed-shaped one (A1 terminal degrade)", async () => {
    const farExp = 4070908800
    const pinned = htmlDoc(
      `https://artifacts.example.test/a/${"1".repeat(64)}?exp=${farExp}&sig=${SIG}`,
    )
    const first = renderPinnedViewer(pinned)
    expect(await screen.findByTestId("artifact-frame")).toBeInTheDocument()
    first.unmount()
    const readsAfterPinned = mocks.api.artifact.mock.calls.length

    const foreign = htmlDoc(
      `https://cdn.example.net/a/${"1".repeat(64)}?exp=${farExp}&sig=${SIG}`,
    )
    // Tiny load/grace timeouts: without the terminal degrade, recovery
    // would re-read and swap the stale panel in within this window.
    renderPinnedViewer(foreign, { loadTimeoutMs: 50, handshakeGraceMs: 50 })
    expect(await screen.findByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-frame")).not.toBeInTheDocument()
    // No handshake cover (it would block the mouse, hide keyboard focus
    // and announce loading forever) and no loading status. jsdom has no
    // hit-testing, so cover-absence + focusability is the honest pin.
    expect(screen.queryByTestId("artifact-handshake-cover")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-viewer-loading")).not.toBeInTheDocument()
    const download = screen.getByTestId("artifact-card-download")
    download.focus()
    expect(download).toHaveFocus()

    // Past every hook timer: still the card, no stale-panel swap, no
    // recovery re-reads (the degrade runs no timers at all).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(screen.queryByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByText("This artifact link has expired")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-handshake-cover")).not.toBeInTheDocument()
    expect(mocks.api.artifact.mock.calls.length).toBe(readsAfterPinned + 1)
  })

  it("degrades a foreign-origin PDF to the generic card in the viewer, frames a pinned one (F6)", async () => {
    const farExp = 4070908800
    const pdf = (url: string) =>
      artifact({
        id: "2".repeat(64),
        title: "Report",
        mime: "application/pdf",
        url,
        expiresAt: "2099-01-01T00:00:00.000Z",
      })
    const first = renderPinnedViewer(
      pdf(`https://artifacts.example.test/a/${"2".repeat(64)}?exp=${farExp}&sig=${SIG}`),
    )
    expect(await screen.findByTestId("artifact-pdf-frame")).toBeInTheDocument()
    first.unmount()

    renderPinnedViewer(
      pdf(`https://cdn.example.net/a/${"2".repeat(64)}?exp=${farExp}&sig=${SIG}`),
    )
    // Degraded to the generic card: its PDF preview stays suppressed, so
    // the card (with download/open actions) is all that renders.
    expect(await screen.findByTestId("artifact-pdf-card")).toBeInTheDocument()
    expect(screen.getByTestId("artifact-card-download")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-pdf-frame")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-handshake-cover")).not.toBeInTheDocument()
  })
})

describe("pin-settle focus (A2)", () => {
  it("settles focus to the /library heading when the pin swap unmounts the focused row", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage()])
    const pending = mockPendingInfo()
    // No-op setup: the pending mock installed above stays in place.
    renderPinned("/library", <LibraryPage />, () => undefined)

    // Pin still pending (null): the correctly-shaped png is untrusted and
    // sits in Files as a focusable row.
    const row = await screen.findByTestId("library-file-item")
    row.focus()
    expect(row).toHaveFocus()

    await act(async () => pending.release(pinnedInfoValue()))

    // Pinned: the png moved to the gallery, the focused row unmounted,
    // focus dropped — and the settle landed it on the page heading.
    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
    expect(row.isConnected).toBe(false)
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Library")
  })

  it("never steals focus on the pin swap when the focused row survives it", async () => {
    const doc = artifact({
      id: "1".repeat(64),
      title: "Calculator",
      mime: "text/html",
      url: `https://artifacts.example.test/a/${"1".repeat(64)}?exp=4070908800&sig=${SIG}`,
    })
    mocks.api.artifacts.mockResolvedValue([doc, pngImage()])
    const pending = mockPendingInfo()
    renderPinned("/library", <LibraryPage />, () => undefined)

    const docRow = await screen.findByTestId("library-document-item")
    docRow.focus()
    expect(docRow).toHaveFocus()

    await act(async () => pending.release(pinnedInfoValue()))

    // Focused document row stayed mounted — focus must not be stolen.
    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
    expect(docRow.isConnected).toBe(true)
    expect(docRow).toHaveFocus()
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus()
  })

  it("settles focus to the /images heading when the pinned gallery replaces the focused empty-state action", async () => {
    mocks.api.artifacts.mockResolvedValue([pngImage()])
    const pending = mockPendingInfo()
    renderPinned("/images", <ImagesPage />, () => undefined)

    const action = await screen.findByTestId("images-empty-action")
    action.focus()
    expect(action).toHaveFocus()

    await act(async () => pending.release(pinnedInfoValue()))

    expect(await screen.findByTestId("artifact-gallery-item")).toBeInTheDocument()
    expect(action.isConnected).toBe(false)
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus()
  })
})

describe("viewer pin pending → settled (N1)", () => {
  const farExp = 4070908800

  it("shows loading (never the card) for a correct-origin HTML while pending, then frames it; chrome Download focus survives the settle", async () => {
    const meta = htmlDoc(`https://artifacts.example.test/a/${"1".repeat(64)}?exp=${farExp}&sig=${SIG}`)
    const pending = mockPendingInfo()
    renderPinnedViewer(meta, {}, () => undefined)

    // Meta ready but info pending: cover shows; neither card nor frame mounts.
    const download = await screen.findByTestId("artifact-download")
    await waitFor(() => expect(download).toBeEnabled())
    expect(await screen.findByTestId("artifact-handshake-cover")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-file-card")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-frame")).not.toBeInTheDocument()
    download.focus()
    expect(download).toHaveFocus()

    await act(async () => pending.release(pinnedInfoValue()))

    expect(await screen.findByTestId("artifact-frame")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-file-card")).not.toBeInTheDocument()
    // Chrome is outside the content swap: same element, focus kept.
    expect(screen.getByTestId("artifact-download")).toBe(download)
    expect(download).toHaveFocus()
  })

  it("mounts the PDF preview only after settle for a correct-origin PDF (no card flash)", async () => {
    const meta = artifact({
      id: "2".repeat(64), title: "Report", mime: "application/pdf",
      url: `https://artifacts.example.test/a/${"2".repeat(64)}?exp=${farExp}&sig=${SIG}`,
      expiresAt: "2099-01-01T00:00:00.000Z",
    })
    const pending = mockPendingInfo()
    renderPinnedViewer(meta, {}, () => undefined)

    const download = await screen.findByTestId("artifact-download")
    await waitFor(() => expect(download).toBeEnabled())
    expect(await screen.findByTestId("artifact-handshake-cover")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-pdf-card")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-pdf-frame")).not.toBeInTheDocument()

    await act(async () => pending.release(pinnedInfoValue()))

    expect(await screen.findByTestId("artifact-pdf-frame")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-pdf-card")).not.toBeInTheDocument()
  })

  it("shows loading while pending, then the terminal card, for a foreign HTML", async () => {
    const meta = htmlDoc(`https://cdn.example.net/a/${"1".repeat(64)}?exp=${farExp}&sig=${SIG}`)
    const pending = mockPendingInfo()
    renderPinnedViewer(meta, {}, () => undefined)

    const download = await screen.findByTestId("artifact-download")
    await waitFor(() => expect(download).toBeEnabled())
    expect(await screen.findByTestId("artifact-handshake-cover")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-file-card")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-frame")).not.toBeInTheDocument()

    await act(async () => pending.release(pinnedInfoValue()))

    expect(await screen.findByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-frame")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-handshake-cover")).not.toBeInTheDocument()
  })
})
