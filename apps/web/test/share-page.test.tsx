import type { ModelInfo, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, useCompletion } from "../src/chat/completion"
import { NEW_DRAFT_KEY, readDraft } from "../src/chat/drafts"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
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
  info: vi.fn(async () => ({ code: { configured: true, expectedVersion: "2" } })),
}))

vi.mock("../src/api/client", () => ({
  api: {
    info: state.info,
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

const MODEL: ModelInfo = {
  id: "fake/echo",
  name: "Fake Echo",
  providerID: "fake",
  providerName: "Fake Provider",
  variants: ["fast"],
  contextLimit: 128_000,
  capabilities: { tools: true, reasoning: false, image: false },
  status: "active",
  default: true,
}

function session(partial: Partial<SessionInfo> & { id: string }): SessionInfo {
  return {
    title: "",
    directory: "",
    created: 0,
    updated: 0,
    pinned: false,
    archived: false,
    paused: false,
    ...partial,
  }
}

function LocationProbe() {
  const location = useLocation()
  return (
    <p data-testid="location-probe">
      {`${location.pathname}${location.search}:${JSON.stringify(location.state)}`}
    </p>
  )
}

function renderShare(entry: string, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={[entry]}>
        <SurfaceProvider>
          <Routes>
            <Route path="/share" element={<SharePage />} />
            <Route path="/" element={<LandingPage />} />
          </Routes>
          <LocationProbe />
        </SurfaceProvider>
      </MemoryRouter>
    </I18nProvider>,
  )
}

/** Flips the completion catalogue through the provider's own refresh path. */
function CatalogueProbe() {
  const completion = useCompletion()
  return (
    <button type="button" data-testid="catalogue-refresh" onClick={() => void completion.refreshModels()}>
      refresh catalogue
    </button>
  )
}

function renderGatedShare(entry: string) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={[entry]}>
        <SurfaceProvider>
          <CompletionProvider>
            <Routes>
              <Route path="/share" element={<SharePage />} />
              <Route path="/" element={<LandingPage />} />
            </Routes>
            <LocationProbe />
            <CatalogueProbe />
          </CompletionProvider>
        </SurfaceProvider>
      </MemoryRouter>
    </I18nProvider>,
  )
}

const textarea = () => screen.getByTestId("composer") as HTMLTextAreaElement

beforeEach(() => {
  window.sessionStorage.clear()
  state.sessions = []
  state.modelList = []
  state.create.mockClear()
})

describe("share target landing route (#86)", () => {
  it("fills the landing composer with the composed draft, scrubs the URL/state and never sends", async () => {
    const user = userEvent.setup()
    renderShare("/share?title=Hello&text=one+two&url=https%3A%2F%2Fexample.com%2Fa")

    await waitFor(() => expect(textarea()).toHaveValue("Hello\n\none two\n\nhttps://example.com/a"))
    // Share-arrival announcement (#86 a11y): the polite live region
    // announces the seeded fill — keyed to the share handoff only.
    const announcement = screen.getByTestId("share-arrival-announcement")
    await waitFor(() =>
      expect(announcement).toHaveTextContent("Shared text added to your draft."),
    )
    expect(announcement).toHaveAttribute("aria-live", "polite")
    expect(announcement).toHaveAttribute("role", "status")
    // Redirected (replace) to the landing route; share params and the
    // router state carrying the draft are both gone from the URL.
    await waitFor(() => expect(screen.getByTestId("location-probe")).toHaveTextContent("/:null"))
    expect(readDraft(NEW_DRAFT_KEY)).toBe("Hello\n\none two\n\nhttps://example.com/a")
    // Never auto-sent: no session created, still on the landing page.
    expect(state.create).not.toHaveBeenCalled()

    await user.type(textarea(), " plus more")
    expect(textarea()).toHaveValue("Hello\n\none two\n\nhttps://example.com/a plus more")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("lands an empty share on the plain new-chat page", async () => {
    renderShare("/share")
    expect(await screen.findByTestId("composer")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId("location-probe")).toHaveTextContent("/:null"))
    expect(textarea()).toHaveValue("")
    // No share seeded a draft, so nothing is announced.
    expect(screen.getByTestId("share-arrival-announcement")).toHaveTextContent("")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("announces nothing on a plain mount without a share", async () => {
    renderShare("/")
    expect(await screen.findByTestId("composer")).toBeInTheDocument()
    const announcement = screen.getByTestId("share-arrival-announcement")
    expect(announcement).toHaveAttribute("aria-live", "polite")
    expect(announcement.textContent).toBe("")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("announces the share arrival in German under the de catalog", async () => {
    renderShare("/share?text=geteilt", "de")
    await waitFor(() => expect(textarea()).toHaveValue("geteilt"))
    await waitFor(() =>
      expect(screen.getByTestId("share-arrival-announcement")).toHaveTextContent(
        "Geteilter Text wurde zu deinem Entwurf hinzugefügt.",
      ),
    )
    expect(state.create).not.toHaveBeenCalled()
  })

  it("keeps the draft editable after the fill (no forced resend on typing)", async () => {
    const user = userEvent.setup()
    renderShare("/share?text=shared%20words")

    const field = await screen.findByTestId("composer")
    await waitFor(() => expect(field).toHaveValue("shared words"))
    await user.clear(field)
    await user.type(field, "rewritten")
    expect(field).toHaveValue("rewritten")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("still fills the composer when sessions already exist", async () => {
    // The composer is unconditional in LandingPage (only the
    // FirstRunGate can swap it out); the session list feeds the
    // suggestions below it, never the fill. A non-empty list must
    // therefore not suppress the share seed.
    state.sessions = [session({ id: "ses_existing", title: "Existing topic", updated: 10 })]
    renderShare("/share?text=shared%20words")

    const field = await screen.findByTestId("composer")
    await waitFor(() => expect(field).toHaveValue("shared words"))
    // The existing session really rendered (suggestions below the composer).
    expect(await screen.findByTestId("landing-suggestions")).toBeInTheDocument()
    expect(screen.getByTestId("landing-suggestion")).toHaveTextContent("Existing topic")
    expect(state.create).not.toHaveBeenCalled()

    // A suggestion tap after the (now cleared) share seed still fills:
    // its nonce must not collide with the consumed seed nonce 1.
    const user = userEvent.setup()
    await user.click(screen.getByTestId("landing-suggestion"))
    await waitFor(() => expect(textarea()).toHaveValue("Existing topic"))
    expect(state.create).not.toHaveBeenCalled()
  })

  it("does not re-apply the share seed when the first-run gate remounts the composer", async () => {
    // Consume-once (#103 mechanism, share producer): the seed
    // fillRequest is cleared in LandingPage after the first commit, so
    // a Composer remounted by the gate cycle reads the persisted
    // (edited) draft instead of having the stale share re-applied.
    window.localStorage.clear()
    state.modelList = [MODEL]
    const user = userEvent.setup()
    renderGatedShare("/share?text=shared%20words")

    const field = await screen.findByTestId("composer")
    await waitFor(() => expect(field).toHaveValue("shared words"))
    await user.type(field, " edited")
    expect(field).toHaveValue("shared words edited")

    // Gate on: empty catalogue swaps the composer for the first-run card.
    state.modelList = []
    await user.click(screen.getByTestId("catalogue-refresh"))
    expect(await screen.findByTestId("first-run-card")).toBeInTheDocument()
    expect(screen.queryByTestId("composer")).not.toBeInTheDocument()

    // Gate off: the composer remounts from the persisted draft; the
    // edited text survives because no seed remains to re-apply. Settle
    // first: a remounted composer's passive fill effect runs after the
    // first paint (which already shows the persisted draft), so a
    // poll-only assertion could pass inside that pre-effect window
    // even against the stale-refill bug.
    state.modelList = [MODEL]
    await user.click(screen.getByTestId("catalogue-refresh"))
    await waitFor(() => expect(textarea()).toBeInTheDocument())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(textarea()).toHaveValue("shared words edited")
    expect(readDraft(NEW_DRAFT_KEY)).toBe("shared words edited")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("keeps a share that arrives while the first-run card is up, for when the gate opens (#103)", async () => {
    // Reload-while-gated residual (doc49): at the seed's first commit the
    // composer is unmounted, so the seed is persisted to the landing draft
    // before the state scrub — opening the gate must surface the share,
    // not an empty field. (The in-session equivalent of the reload case:
    // storage is the only copy either way once the state is scrubbed.)
    window.localStorage.clear()
    state.modelList = []
    const user = userEvent.setup()
    renderGatedShare("/share?text=shared%20words")

    expect(await screen.findByTestId("first-run-card")).toBeInTheDocument()
    expect(screen.queryByTestId("composer")).not.toBeInTheDocument()
    expect(readDraft(NEW_DRAFT_KEY)).toBe("shared words")

    state.modelList = [MODEL]
    await user.click(screen.getByTestId("catalogue-refresh"))
    await waitFor(() => expect(textarea()).toHaveValue("shared words"))
    expect(state.create).not.toHaveBeenCalled()
  })
})
