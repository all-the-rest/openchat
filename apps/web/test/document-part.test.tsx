import type { ArtifactPart, ArtifactResponse } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { I18nProvider } from "../src/i18n/provider"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { DocumentPart } from "../src/artifacts/DocumentPart"
import { DocumentPanelProvider } from "../src/artifacts/documentPanel"
import { TranscriptArtifact } from "../src/artifacts/TranscriptArtifact"

const mocks = vi.hoisted(() => ({ info: vi.fn(), artifact: vi.fn(), artifactDownload: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const ID = "a".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const SIG = "s".repeat(43)
const URL = `${ORIGIN}/a/${ID}?exp=4070908800&sig=${SIG}`
const summary = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 3,
  kind: "markdown" as const,
}

function part(overrides: Partial<ArtifactPart> = {}): ArtifactPart {
  return {
    type: "artifact",
    id: "part_1",
    artifactID: ID,
    title: "Quarterly report",
    ...overrides,
  }
}

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  return {
    id: ID,
    title: "Quarterly report",
    bytes: 7,
    createdAt: "2026-12-17T12:00:00.000Z",
    url: URL,
    expiresAt: "2099-01-01T00:00:00.000Z",
    ...overrides,
  }
}

function renderView(ui: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter><SurfaceProvider>{ui}</SurfaceProvider></MemoryRouter>
    </I18nProvider>,
  )
}

beforeEach(() => {
  mocks.info.mockReset()
  mocks.artifact.mockReset()
  mocks.artifactDownload.mockReset()
  mocks.info.mockResolvedValue({ artifacts: { available: true, origin: ORIGIN } })
  mocks.artifact.mockResolvedValue(artifact())
  mocks.artifactDownload.mockResolvedValue(new Blob(["# hello"], { type: "text/markdown" }))
})

describe("read-only document part", () => {
  it("shows the version and translated kind line", async () => {
    renderView(<DocumentPart part={part({ document: summary })} />)
    expect(await screen.findByText("Version 3 · Markdown")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Quarterly report" })).toBeTruthy()
  })

  it("renders markdown source as escaped text in a capped region", async () => {
    const hostile = '<img src=x onerror="alert(1)">\n# heading'
    mocks.artifactDownload.mockResolvedValue(new Blob([hostile], { type: "text/markdown" }))
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "markdown" } })} />)
    const source = await screen.findByTestId("document-part-source")
    expect(source.textContent).toBe(hostile)
    expect(source.querySelector("img")).toBeNull()
    expect(source.className).toContain("max-h-64")
    expect(mocks.artifactDownload).toHaveBeenCalledWith(ID)
  })

  it("renders text source without compiling it", async () => {
    mocks.artifactDownload.mockResolvedValue(new Blob(["<script>alert(1)</script>"], { type: "text/plain" }))
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "text" } })} />)
    const source = await screen.findByTestId("document-part-source")
    expect(source.textContent).toBe("<script>alert(1)</script>")
    expect(source.querySelector("script")).toBeNull()
  })

  it("frames validated html-email on the pinned origin only", async () => {
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "html-email" } })} />)
    await waitFor(() => expect(screen.getByTestId("artifact-frame")).toBeTruthy())
    const frame = screen.getByTestId("artifact-frame") as HTMLIFrameElement
    expect(frame.getAttribute("src")).toBe(URL)
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(mocks.artifactDownload).not.toHaveBeenCalled()
  })

  it("downloads an authored document directly using its stored format", async () => {
    mocks.artifact.mockResolvedValue(artifact({ mime: "text/markdown; charset=utf-8" }))
    const blob = new Blob(["# report"], { type: "text/markdown" })
    mocks.artifactDownload.mockResolvedValue(blob)
    const create = vi.fn(() => "blob:document")
    const revoke = vi.fn()
    Object.defineProperty(globalThis.URL, "createObjectURL", { value: create, configurable: true })
    Object.defineProperty(globalThis.URL, "revokeObjectURL", { value: revoke, configurable: true })
    const filenames: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      filenames.push(this.download)
    })
    try {
      renderView(<DocumentPart part={part({ document: summary })} />)
      await screen.findByTestId("document-part-source")
      fireEvent.click(screen.getByTestId("document-part-download"))
      await waitFor(() => expect(click).toHaveBeenCalledTimes(1))
      expect(filenames).toEqual(["Quarterly report.md"])
      expect(create).toHaveBeenCalledWith(blob)
      expect(mocks.artifactDownload).toHaveBeenLastCalledWith(ID)
    } finally {
      click.mockRestore()
    }
  })

  it("reports a failed document download and permits retry", async () => {
    mocks.artifactDownload.mockRejectedValueOnce(new Error("unavailable"))
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "html-email" } })} />)
    const button = await screen.findByTestId("document-part-download")
    fireEvent.click(button)
    expect(await screen.findByText("The download failed. Try again.")).toBeTruthy()
    expect(button).not.toBeDisabled()
  })

  it("never mounts a frame for an unverified signed URL", async () => {
    mocks.artifact.mockResolvedValue(artifact({ url: `https://cdn.example.net/a/${ID}?exp=1&sig=${SIG}` }))
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "html-email" } })} />)
    expect(await screen.findByText("The document link could not be verified.")).toBeTruthy()
    expect(screen.queryByTestId("artifact-frame")).toBeNull()
  })

  it("shows loading and missing states", async () => {
    renderView(<DocumentPart part={part({ document: summary })} />)
    expect(screen.getByRole("status").textContent).toContain("Loading artifact")
    expect(await screen.findByTestId("document-part-source")).toBeTruthy()
    mocks.artifact.mockRejectedValueOnce(new Error("404"))
    mocks.artifactDownload.mockReset()
    renderView(<DocumentPart part={part({ document: summary })} />)
    expect(await screen.findByRole("alert")).toBeTruthy()
  })

  it("does not render or download mismatched document metadata", async () => {
    mocks.artifact.mockResolvedValue(artifact({ id: "b".repeat(64) }))
    renderView(<DocumentPart part={part({ document: summary })} />)
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.queryByTestId("document-part-source")).toBeNull()
    expect(screen.queryByTestId("document-part-download")).toBeNull()
    expect(mocks.artifactDownload).not.toHaveBeenCalled()
  })

  it("never frames mismatched document metadata", async () => {
    const otherID = "b".repeat(64)
    mocks.artifact.mockResolvedValue(artifact({ id: otherID, url: `${ORIGIN}/a/${otherID}?exp=4070908800&sig=${SIG}` }))
    renderView(<DocumentPart part={part({ document: { ...summary, kind: "html-email" } })} />)
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.queryByTestId("artifact-frame")).toBeNull()
    expect(mocks.artifactDownload).not.toHaveBeenCalled()
  })

  it("reports a failed source read", async () => {
    mocks.artifactDownload.mockRejectedValueOnce(new Error("failed"))
    renderView(<DocumentPart part={part({ document: summary })} />)
    expect(await screen.findByText("The document source could not be loaded.")).toBeTruthy()
  })

  it("branches from the transcript renderer without a duplicate metadata read", async () => {
    renderView(<TranscriptArtifact part={part({ document: summary })} />)
    expect(await screen.findByTestId("document-part")).toBeTruthy()
    expect(mocks.artifact).toHaveBeenCalledTimes(1)
    expect(mocks.artifact).toHaveBeenCalledWith(ID)
  })

  it("offers Edit inside the side panel without re-reading the metadata", async () => {
    const onOpen = vi.fn()
    renderView(
      <DocumentPanelProvider onOpen={onOpen}>
        <DocumentPart part={part({ document: summary })} />
      </DocumentPanelProvider>,
    )
    await screen.findByTestId("document-part-source")
    fireEvent.click(screen.getByTestId("document-part-edit"))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(mocks.artifact).toHaveBeenCalledTimes(1)
  })
})
