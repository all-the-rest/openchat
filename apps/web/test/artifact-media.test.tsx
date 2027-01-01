import type { ArtifactResponse } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactCard } from "../src/artifacts/ArtifactCard"
import { TranscriptArtifact } from "../src/artifacts/TranscriptArtifact"
import { ImageGallery } from "../src/artifacts/ImageGallery"
import { PdfPreview } from "../src/artifacts/PdfPreview"
import { isImageArtifact, isTrustedArtifactUrl } from "../src/artifacts/media"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ artifactDownload: vi.fn(), artifact: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const ID = "a".repeat(64)
const OTHER = "b".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const SIG = "s".repeat(43)
const URL = `${ORIGIN}/a/${ID}?exp=1763488800&sig=${SIG}`

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  return {
    id: ID,
    title: "Quarterly chart",
    bytes: 2048,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: URL,
    expiresAt: "2026-11-18T13:00:00.000Z",
    mime: "image/png",
    ...overrides,
  }
}

function renderView(ui: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>,
  )
}

beforeEach(() => {
  mocks.artifactDownload.mockReset()
  mocks.artifact.mockReset()
})

describe("artifact URL trust", () => {
  it("accepts a signed artifact URL for the same id on the pinned origin", () => {
    expect(isTrustedArtifactUrl(URL, ID, ORIGIN)).toBe(true)
  })

  it("accepts the owner-namespaced form a non-owner's signed URL uses", () => {
    const namespace = "0123456789abcdef0123456789abcdef"
    const at = (path: string) => `${ORIGIN}${path}?exp=1763488800&sig=${SIG}`
    expect(isTrustedArtifactUrl(at(`/a/o/${namespace}/${ID}`), ID, ORIGIN)).toBe(true)
    // The id is still the last segment and still checked.
    expect(isTrustedArtifactUrl(at(`/a/o/${namespace}/${OTHER}`), ID, ORIGIN)).toBe(false)
    // A namespace is 32 lowercase hex, never a lookalike. (`..` is normalized
    // away by the URL parser into the legacy path, whose signature cannot
    // verify at the host, so it is not a shape the check has to reject.)
    for (const bad of ["A".repeat(32), "a".repeat(31), "a".repeat(33)]) {
      expect(isTrustedArtifactUrl(at(`/a/o/${bad}/${ID}`), ID, ORIGIN)).toBe(false)
    }
  })

  it.each([
    ["another artifact's id", `${ORIGIN}/a/${OTHER}?exp=1763488800&sig=${SIG}`, ID, ORIGIN],
    ["a third-party origin", `https://cdn.example.net/a/${ID}?exp=1763488800&sig=${SIG}`, ID, ORIGIN],
    ["a data URL", `data:image/png;base64,AAAA`, ID, ORIGIN],
    ["a relative URL", `/a/${ID}?exp=1763488800&sig=${SIG}`, ID, ORIGIN],
    ["a missing signature", `${ORIGIN}/a/${ID}?exp=1763488800`, ID, ORIGIN],
  ])("rejects %s", (_label, url, id, origin) => {
    expect(isTrustedArtifactUrl(String(url), String(id), String(origin))).toBe(false)
  })

  it("only treats the four image MIME types as images", () => {
    expect(isImageArtifact(artifact(), ORIGIN)).toBe(true)
    expect(isImageArtifact(artifact({ mime: "image/svg+xml" }), ORIGIN)).toBe(false)
    expect(isImageArtifact(artifact({ mime: "text/html" }), ORIGIN)).toBe(false)
    expect(isImageArtifact(artifact({ mime: undefined }), ORIGIN)).toBe(false)
  })

  it("rejects a well-formed signed URL on a foreign origin when the pin is supplied (#104)", () => {
    const foreign = `https://cdn.example.net/a/${ID}?exp=1763488800&sig=${SIG}`
    expect(isTrustedArtifactUrl(foreign, ID, ORIGIN)).toBe(false)
    expect(isImageArtifact(artifact({ url: foreign }), ORIGIN)).toBe(false)
    // SVG stays excluded even on the correct origin with a signed shape.
    expect(isImageArtifact(artifact({ mime: "image/svg+xml" }), ORIGIN)).toBe(false)
  })

  it("fails closed on a null origin pin", () => {
    // No known origin (#104): nothing is trusted, not even a correctly
    // shaped URL on the would-be origin.
    expect(isTrustedArtifactUrl(URL, ID, null)).toBe(false)
    expect(isImageArtifact(artifact(), null)).toBe(false)
  })

  it("fails closed on a runtime-omitted (undefined) pin — no shape-only fallback (F1)", () => {
    // The type requires the pin; an untyped/mixed-version caller passing
    // undefined must still fail closed at runtime, never shape-accept.
    const omitted = undefined as unknown as string | null
    expect(isTrustedArtifactUrl(URL, ID, omitted)).toBe(false)
    expect(isImageArtifact(artifact(), omitted)).toBe(false)
  })
})

describe("artifact image card", () => {
  it("renders a lazy image with alt text and token-capped dimensions", () => {
    renderView(<ArtifactCard artifact={artifact()} artifactOrigin={ORIGIN} />)
    const image = screen.getByTestId("artifact-image")
    expect(image).toHaveAttribute("src", URL)
    expect(image).toHaveAttribute("alt", "Quarterly chart")
    expect(image).toHaveAttribute("loading", "lazy")
    expect(image.className).toContain("max-h-image-preview")
    expect(screen.getByTestId("artifact-image-card")).toBeInTheDocument()
  })

  it("downgrades to a generic card on a null origin pin (fail closed, #104)", () => {
    renderView(<ArtifactCard artifact={artifact()} artifactOrigin={null} />)
    expect(screen.getByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-image")).not.toBeInTheDocument()
  })

  it("downgrades to a generic card when the pin prop is omitted entirely (F1 default null)", () => {
    renderView(<ArtifactCard artifact={artifact()} />)
    expect(screen.getByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-image")).not.toBeInTheDocument()
  })

  it("downgrades to a generic card when the URL is not a trusted signed URL", () => {
    renderView(
      <ArtifactCard artifact={artifact({ url: "https://cdn.example.net/chart.png" })} artifactOrigin={ORIGIN} />,
    )
    expect(screen.getByTestId("artifact-file-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-image")).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-image-card")).not.toBeInTheDocument()
  })

  it("uses the sniffed MIME for the download filename", async () => {
    mocks.artifactDownload.mockResolvedValue(new Blob(["png"]))
    const create = vi.fn(() => "blob:test")
    const revoke = vi.fn()
    Object.defineProperty(globalThis.URL, "createObjectURL", { value: create, configurable: true })
    Object.defineProperty(globalThis.URL, "revokeObjectURL", { value: revoke, configurable: true })
    renderView(<ArtifactCard artifact={artifact()} artifactOrigin={ORIGIN} />)
    await userEvent.click(screen.getByTestId("artifact-card-download"))
    await waitFor(() => expect(mocks.artifactDownload).toHaveBeenCalledWith(ID))
    expect(create).toHaveBeenCalled()
  })
})

describe("PDF preview", () => {
  const pdf = artifact({ mime: "application/pdf", url: `${ORIGIN}/a/${ID}?exp=1763488800&sig=${SIG}` })

  it("embeds only the artifact origin's signed URL in a sandboxed frame", () => {
    renderView(<PdfPreview artifact={pdf} artifactOrigin={ORIGIN} />)
    const frame = screen.getByTestId("artifact-pdf-frame")
    expect(frame).toHaveAttribute("src", pdf.url)
    expect(frame).toHaveAttribute("sandbox", "allow-scripts")
    expect(frame).not.toHaveAttribute("srcdoc")
    expect(frame.getAttribute("src")).not.toMatch(/^data:|cdn\.example/)
  })

  it("renders nothing for a third-party URL", () => {
    const { container } = renderView(
      <PdfPreview artifact={{ ...pdf, url: "https://cdn.example.net/doc.pdf" }} artifactOrigin={ORIGIN} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe("image gallery", () => {
  it("shows only image artifacts as links that open the viewer", () => {
    renderView(
      <ImageGallery
        artifacts={[
          artifact(),
          artifact({ id: OTHER, title: "Report", mime: "application/pdf" }),
        ]}
        artifactOrigin={ORIGIN}
      />,
    )
    expect(screen.getByTestId("artifact-gallery")).toBeInTheDocument()
    expect(screen.getAllByTestId("artifact-gallery-item")).toHaveLength(1)
    const link = screen.getByRole("link", { name: "Open Quarterly chart" })
    expect(link).toHaveAttribute("href", `/artifacts/${ID}`)
    expect(screen.getByTestId("artifact-gallery-image")).toHaveAttribute("loading", "lazy")
    // Stable tile box (#83): the fixed aspect keeps late loads from shifting the grid.
    expect(screen.getByTestId("artifact-gallery-image").className).toContain("aspect-[4/3]")
    expect(screen.getByTestId("artifact-gallery-image").className).toContain("object-cover")
  })

  it("renders nothing without image artifacts", () => {
    const { container } = renderView(
      <ImageGallery artifacts={[artifact({ mime: "application/pdf" })]} artifactOrigin={ORIGIN} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

function transcriptPart(id = ID, title = "Published attachment") {
  return { type: "artifact" as const, id: "part", artifactID: id, title }
}

describe("published attachment transcript cards", () => {
  it("defers the PDF frame to the explicit viewer route and keeps a direct download action", async () => {
    mocks.artifact.mockResolvedValue(artifact({ mime: "application/pdf", title: "Report" }))
    renderView(<TranscriptArtifact part={transcriptPart()} />)
    expect(await screen.findByTestId("artifact-pdf-card")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-pdf-frame")).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Open Report" })).toHaveAttribute("href", `/artifacts/${ID}`)
    expect(screen.getByTestId("artifact-card-download")).toBeEnabled()
    expect(mocks.artifactDownload).not.toHaveBeenCalled()
  })

  it("keeps pinned-origin image previews inline while PDF preview is deferred", () => {
    renderView(<ArtifactCard artifact={artifact()} artifactOrigin={ORIGIN} previewPdf={false} />)
    expect(screen.getByTestId("artifact-image")).toHaveAttribute("src", URL)
  })

  it("retries metadata loading without changing artifact identity", async () => {
    mocks.artifact.mockRejectedValueOnce(new Error("temporary"))
    mocks.artifact.mockResolvedValueOnce(artifact({ mime: "application/pdf", title: "Report" }))
    renderView(<TranscriptArtifact part={transcriptPart()} />)
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("artifact-pdf-card")).toBeInTheDocument()
    expect(mocks.artifact.mock.calls).toEqual([[ID], [ID]])
  })

  it("does not render a metadata response carrying a different artifact id", async () => {
    mocks.artifact.mockResolvedValue(artifact({ id: OTHER }))
    renderView(<TranscriptArtifact part={transcriptPart()} />)
    expect(await screen.findByRole("alert")).toBeInTheDocument()
    expect(screen.queryByTestId("artifact-card-download")).not.toBeInTheDocument()
  })

  it("replaces a previous card with the new identity while its metadata is pending", async () => {
    mocks.artifact.mockResolvedValueOnce(artifact({ title: "First report", mime: "application/pdf" }))
    let resolveNext!: (value: ArtifactResponse) => void
    mocks.artifact.mockReturnValueOnce(new Promise<ArtifactResponse>((resolve) => { resolveNext = resolve }))
    const view = (id: string, title: string) => (
      <I18nProvider initialLocale="en">
        <MemoryRouter><TranscriptArtifact part={transcriptPart(id, title)} /></MemoryRouter>
      </I18nProvider>
    )
    const { rerender } = render(view(ID, "First report"))
    expect(await screen.findByRole("link", { name: "Open First report" })).toBeInTheDocument()
    rerender(view(OTHER, "Second report"))
    expect(screen.queryByRole("link", { name: "Open First report" })).not.toBeInTheDocument()
    expect(screen.queryByTestId("artifact-card-download")).not.toBeInTheDocument()
    expect(screen.getByRole("status")).toBeInTheDocument()
    resolveNext(artifact({ id: OTHER, title: "Second report", mime: "application/pdf" }))
    expect(await screen.findByRole("link", { name: "Open Second report" })).toHaveAttribute("href", `/artifacts/${OTHER}`)
  })
})
