import type { ArtifactPart, ArtifactResponse } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DocumentPart } from "../src/artifacts/DocumentPart"
import { DocumentPanelProvider } from "../src/artifacts/documentPanel"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ info: vi.fn(), artifact: vi.fn(), artifactDownload: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const ID = "a".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const URL = `${ORIGIN}/a/${ID}?exp=4070908800&sig=${"s".repeat(43)}`
const summary = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 2,
  kind: "markdown" as const,
}

function part(overrides: Partial<ArtifactPart> = {}): ArtifactPart {
  return {
    type: "artifact",
    id: "part_1",
    artifactID: ID,
    title: "Quarterly report",
    document: summary,
    ...overrides,
  }
}

function artifact(): ArtifactResponse {
  return {
    id: ID,
    title: "Quarterly report",
    bytes: 7,
    createdAt: "2026-12-17T12:00:00.000Z",
    url: URL,
    expiresAt: "2099-01-01T00:00:00.000Z",
  }
}

function renderView(ui: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter>
        <SurfaceProvider>{ui}</SurfaceProvider>
      </MemoryRouter>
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

describe("document panel seam", () => {
  it("opens the editor target from a markdown part", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    renderView(
      <DocumentPanelProvider onOpen={onOpen}>
        <DocumentPart part={part()} />
      </DocumentPanelProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("document-part-edit")).toBeInTheDocument())
    await user.click(screen.getByTestId("document-part-edit"))
    expect(onOpen).toHaveBeenCalledWith({
      documentID: summary.documentID,
      versionID: summary.versionID,
      contentID: ID,
      kind: "markdown",
      title: "Quarterly report",
    })
  })

  it("offers Edit for text parts too", async () => {
    renderView(
      <DocumentPanelProvider onOpen={vi.fn()}>
        <DocumentPart part={part({ document: { ...summary, kind: "text" } })} />
      </DocumentPanelProvider>,
    )
    expect(await screen.findByTestId("document-part-edit")).toBeInTheDocument()
  })

  it("offers Edit for html-email inside the panel too", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    renderView(
      <DocumentPanelProvider onOpen={onOpen}>
        <DocumentPart part={part({ document: { ...summary, kind: "html-email" } })} />
      </DocumentPanelProvider>,
    )
    await user.click(await screen.findByTestId("document-part-edit"))
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ documentID: summary.documentID, kind: "html-email" }),
    )
  })

  it("has no Edit action without a panel provider", async () => {
    renderView(<DocumentPart part={part()} />)
    await waitFor(() => expect(mocks.artifact).toHaveBeenCalled())
    expect(screen.queryByTestId("document-part-edit")).toBeNull()
  })
})
