import type { ArtifactResponse } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ArtifactViewer } from "../src/artifacts/ArtifactViewer"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({ info: vi.fn(), artifact: vi.fn(), artifactDownload: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const ID = "a".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const URL = `${ORIGIN}/a/${ID}?exp=4070908800&sig=${"s".repeat(43)}`

function meta(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  return {
    id: ID,
    title: "Static mail",
    bytes: 128,
    createdAt: "2026-12-17T12:00:00.000Z",
    url: URL,
    expiresAt: "2099-01-01T00:00:00.000Z",
    mime: "text/html; charset=utf-8",
    document: {
      documentID: "123e4567-e89b-12d3-a456-426614174000",
      versionID: "123e4567-e89b-12d3-a456-426614174001",
      version: 2,
      kind: "html-email",
    },
    ...overrides,
  }
}

function providers(children: ReactNode) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[`/artifacts/${ID}`]}>
          <SurfaceProvider>
            <Routes>
              <Route path="/artifacts/:id" element={children} />
              <Route path="/artifacts" element={<p>artifact list</p>} />
            </Routes>
          </SurfaceProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  mocks.info.mockReset()
  mocks.artifact.mockReset()
  mocks.artifactDownload.mockReset()
  mocks.info.mockResolvedValue({ artifacts: { available: true, origin: ORIGIN } })
  mocks.artifact.mockResolvedValue(meta())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("bridge-free document viewer", () => {
  it("shows the version and kind in the chrome", async () => {
    providers(<ArtifactViewer />)
    expect(await screen.findByTestId("artifact-viewer-meta")).toBeTruthy()
    expect(screen.getByTestId("artifact-viewer-meta").textContent).toContain("Version 2")
    expect(screen.getByTestId("artifact-viewer-meta").textContent).toContain("HTML email")
  })

  it("accepts a loaded static frame without a handshake grace or a re-mint", async () => {
    providers(<ArtifactViewer handshakeGraceMs={20} loadTimeoutMs={100} />)
    const frame = await screen.findByTestId("artifact-frame")
    expect(mocks.artifact).toHaveBeenCalledTimes(1)
    fireEvent.load(frame)
    await waitFor(() => {
      expect((screen.getByTestId("artifact-present") as HTMLButtonElement).disabled).toBe(false)
    })
    expect(mocks.artifact).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("artifact-frame")).toBe(frame)
  })
})
