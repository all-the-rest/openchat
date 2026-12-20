import type { ModelInfo, SessionInfo } from "@openchat/contracts"
import { StrictMode } from "react"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { LandingPage } from "../src/pages/LandingPage"
import { SharePage } from "../src/pages/SharePage"

const state = vi.hoisted(() => ({
  sessions: [] as SessionInfo[],
  modelList: [] as ModelInfo[],
  create: vi.fn(async () => ({
    id: "ses_new",
    title: "",
    directory: "",
    created: 0,
    updated: 0,
    pinned: false,
    archived: false,
    paused: false,
  })),
  deleteSession: vi.fn(async () => undefined),
  uploadChatFile: vi.fn(async () => ({
    name: "stored-photo.png",
    displayName: "photo.png",
    size: 3,
    mtime: "2026-01-01T00:00:00.000Z",
    mime: "image/png",
    origin: "upload" as const,
    sha256: "0".repeat(64),
  })),
}))

vi.mock("../src/api/client", () => ({
  api: {
    info: vi.fn(async () => ({ code: { configured: true, expectedVersion: "2" } })),
    models: vi.fn(async () => state.modelList),
    agents: vi.fn(async () => []),
    providers: vi.fn(async () => []),
    providerStatus: vi.fn(async () => ({ models: state.modelList })),
    deleteSession: state.deleteSession,
    uploadChatFile: state.uploadChatFile,
  },
}))
vi.mock("../src/api/events", () => ({
  useEventStream: () => ({ connection: "open", reconnect: 0 }),
}))
vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: state.sessions,
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: state.create,
  }),
}))

function LocationProbe() {
  const location = useLocation()
  return (
    <p data-testid="location-probe">
      {`${location.pathname}${location.search}:${JSON.stringify(location.state)}`}
    </p>
  )
}

/** StrictMode: the one-time stash claim must survive the double effect. */
function renderStrictShare(entry: string) {
  return render(
    <StrictMode>
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/share" element={<SharePage />} />
            <Route path="/" element={<LandingPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </I18nProvider>
    </StrictMode>,
  )
}

/** The one-time stash token shape the URL parser accepts. */
const STASH_TOKEN = "A".repeat(43)

/**
 * A response shaped like the BFF claim: multipart form data the client parses
 * with `formData()`. jsdom's Response has no multipart encoder, so the parsed
 * form is stubbed directly while the File/FormData classes stay jsdom's.
 */
function stashResponse(fields: { title?: string; text?: string; url?: string; files?: string[] }) {
  const form = new FormData()
  form.set("title", fields.title ?? "")
  form.set("text", fields.text ?? "")
  form.set("url", fields.url ?? "")
  for (const name of fields.files ?? []) {
    form.append("files", new File(["png"], name, { type: "image/png" }))
  }
  const response = new Response(null, { status: 200 })
  vi.spyOn(response, "formData").mockResolvedValue(form)
  return response
}

const textarea = () => screen.getByTestId("composer") as HTMLTextAreaElement

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState(null, "", "/")
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("POST share-target handoff (#105)", () => {
  it("claims the stash once and offers its files as pending chips, never uploaded", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(stashResponse({ title: "Title", text: "words", files: ["photo.png"] }))
    vi.stubGlobal("fetch", fetchMock)
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)

    await waitFor(() => expect(textarea()).toHaveValue("Title\n\nwords"))
    const chip = await screen.findByTestId("pending-share-file")
    expect(chip).toHaveAttribute("data-status", "pending")
    expect(screen.getByTestId("pending-share-file-name")).toHaveTextContent("photo.png")
    // StrictMode mounts effects twice; the one-time token is claimed once.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/share/stash/${STASH_TOKEN}`)
    // Held, not uploaded, and no chat was created.
    expect(state.uploadChatFile).not.toHaveBeenCalled()
    expect(state.create).not.toHaveBeenCalled()
    // The token URL is scrubbed from history.
    await waitFor(() => expect(screen.getByTestId("location-probe")).toHaveTextContent("/:null"))
    // Arrival is announced for files too.
    expect(screen.getByTestId("share-arrival-announcement")).toHaveTextContent(
      "Shared files added to your draft.",
    )
  })

  it("uploads and references pending files only when the owner sends", async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(stashResponse({ text: "look", files: ["photo.png"] })),
    )
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)
    await screen.findByTestId("pending-share-file")

    await user.type(textarea(), " please")
    await user.click(screen.getByTestId("send"))

    await waitFor(() =>
      expect(state.uploadChatFile).toHaveBeenCalledWith("ses_new", "photo.png", expect.any(File)),
    )
    expect(state.create).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.getByTestId("location-probe")).toHaveTextContent("/c/ses_new:"))
    const probe = screen.getByTestId("location-probe").textContent ?? ""
    expect(probe).toContain("look please")
    expect(probe).toContain("Attached files:")
    expect(probe).toContain("stored-photo.png (/workspace/chats/ses_new/files/stored-photo.png)")
  })

  it("allows sending a file-only share (nothing typed)", async () => {
    const user = userEvent.setup()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(stashResponse({ files: ["photo.png"] })))
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)
    await screen.findByTestId("pending-share-file")

    expect(screen.getByTestId("send")).toBeEnabled()
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(state.uploadChatFile).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId("location-probe")).toHaveTextContent("/c/ses_new:"))
    expect(screen.getByTestId("location-probe").textContent).toContain("Attached files:")
  })

  it("keeps the draft and files when an upload fails, marking the chip", async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(stashResponse({ text: "keep me", files: ["photo.png"] })),
    )
    state.uploadChatFile.mockRejectedValueOnce(new Error("refused"))
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)
    await screen.findByTestId("pending-share-file")

    await user.click(screen.getByTestId("send"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The shared files could not be uploaded. Try again or remove them.",
    )
    expect(screen.getByTestId("pending-share-file")).toHaveAttribute("data-status", "error")
    // Nothing was lost: still on the landing page with the draft and the file.
    expect(textarea()).toHaveValue("keep me")
    expect(screen.getByTestId("pending-share-file")).toBeInTheDocument()
    // The throwaway chat created for the upload is cleaned up best effort.
    await waitFor(() => expect(state.deleteSession).toHaveBeenCalledWith("ses_new"))
    expect(screen.getByTestId("location-probe")).toHaveTextContent("/:null")
  })

  it("removes a pending file without uploading it", async () => {
    const user = userEvent.setup()
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(stashResponse({ files: ["photo.png"] })))
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)
    await screen.findByTestId("pending-share-file")

    await user.click(screen.getByTestId("pending-share-file-remove"))
    expect(screen.queryByTestId("pending-share-file")).not.toBeInTheDocument()
    expect(state.uploadChatFile).not.toHaveBeenCalled()
  })

  it("scrubs the one-time token before the claim settles, even when it fails", async () => {
    // The page really arrived on the token URL; the browser URL is the leak
    // channel the scrub closes, so the test seeds it (MemoryRouter does not).
    window.history.replaceState(null, "", `/share?stash=${STASH_TOKEN}`)
    let settle!: (response: Response) => void
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          settle = resolve
        }),
    )
    vi.stubGlobal("fetch", fetchMock)
    renderStrictShare(`/share?stash=${STASH_TOKEN}`)

    // Still in flight: the bearer token is already gone from the address bar.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(window.location.pathname).toBe("/share")
    expect(window.location.search).toBe("")

    settle(new Response(null, { status: 404 }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The shared content is no longer available. Share it again.",
    )
    expect(screen.queryByTestId("pending-share-file")).not.toBeInTheDocument()
    // A failed claim does not put the token back.
    expect(window.location.search).toBe("")
  })

  it("explains a share the BFF refused", async () => {
    renderStrictShare("/share?shareError=too_large")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The shared files are too large. The limit is 20 MiB per file and in total.",
    )
  })
})
