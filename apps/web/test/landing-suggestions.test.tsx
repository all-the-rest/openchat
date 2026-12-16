import type { SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NEW_DRAFT_KEY, readDraft, writeDraft } from "../src/chat/drafts"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { LandingPage } from "../src/pages/LandingPage"
import { landingSuggestionTitles } from "../src/pages/LandingSuggestions"

const state = vi.hoisted(() => ({
  sessions: [] as SessionInfo[],
  loading: false,
  failed: false,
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
  info: vi.fn(async () => ({ code: { configured: true, expectedVersion: "2" } })),
}))

vi.mock("../src/api/client", () => ({ api: { info: state.info } }))
vi.mock("../src/api/events", () => ({
  useEventStream: () => ({ connection: "open", reconnect: 0 }),
}))
vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: state.sessions,
    loading: state.loading,
    failed: state.failed,
    refresh: vi.fn(),
    create: state.create,
  }),
}))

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

function renderLanding(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={["/"]}>
        <SurfaceProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
          </Routes>
        </SurfaceProvider>
      </MemoryRouter>
    </I18nProvider>,
  )
}

const textarea = () => screen.getByTestId("composer") as HTMLTextAreaElement

beforeEach(() => {
  window.sessionStorage.clear()
  state.sessions = []
  state.loading = false
  state.failed = false
  state.create.mockClear()
})

describe("landing suggestion titles (derivation)", () => {
  it("orders by recency, skips empty/archived/child titles, dedupes and caps at three", () => {
    const sessions = [
      session({ id: "s1", title: "Oldest topic", updated: 30 }),
      session({ id: "s2", title: "   ", updated: 100 }),
      session({ id: "s3", title: "Middle topic", updated: 50 }),
      session({ id: "s4", title: "Middle topic", updated: 60 }),
      session({ id: "s5", title: "Newest topic", updated: 90 }),
      session({ id: "s6", title: "Fourth topic", updated: 5 }),
      session({ id: "s7", title: "Archived topic", updated: 200, archived: true }),
      session({ id: "s8", title: "Child topic", updated: 300, parentID: "s5" }),
      session({ id: "s9", title: "", updated: 400 }),
    ]

    expect(landingSuggestionTitles(sessions)).toEqual([
      "Newest topic",
      "Middle topic",
      "Oldest topic",
    ])
  })
})

describe("landing suggestions", () => {
  it("renders nothing at all for a fresh profile (no sessions)", async () => {
    renderLanding()
    expect(await screen.findByTestId("composer")).toBeInTheDocument()

    expect(screen.queryByTestId("landing-suggestions")).not.toBeInTheDocument()
    expect(screen.queryAllByTestId("landing-suggestion")).toHaveLength(0)
    expect(screen.queryByRole("region")).not.toBeInTheDocument()
  })

  it("renders nothing while the session list is loading or failed", async () => {
    state.sessions = [session({ id: "s1", title: "Recent topic", updated: 10 })]

    state.loading = true
    const loadingView = renderLanding()
    expect(await screen.findByTestId("composer")).toBeInTheDocument()
    expect(screen.queryByTestId("landing-suggestions")).not.toBeInTheDocument()
    loadingView.unmount()

    state.loading = false
    state.failed = true
    renderLanding()
    expect(await screen.findByTestId("composer")).toBeInTheDocument()
    expect(screen.queryByTestId("landing-suggestions")).not.toBeInTheDocument()
    expect(screen.queryAllByTestId("landing-suggestion")).toHaveLength(0)
  })

  it("renders 1–3 items in recency order with 52px rows and skips the rest", async () => {
    state.sessions = [
      session({ id: "s1", title: "Oldest topic", updated: 30 }),
      session({ id: "s2", title: "Newest topic", updated: 90 }),
      session({ id: "s3", title: "Middle topic", updated: 50 }),
      session({ id: "s4", title: "Fourth topic", updated: 5 }),
    ]
    renderLanding()

    const items = await screen.findAllByTestId("landing-suggestion")
    expect(items.map((item) => item.textContent)).toEqual([
      "Newest topic",
      "Middle topic",
      "Oldest topic",
    ])
    expect(screen.queryByText("Fourth topic")).not.toBeInTheDocument()
    // Mobile-first row geometry (spec 15 MV-05): full-width 52px rows below
    // `sm`, auto-width chips at `sm` and up, 16px radius band.
    const container = screen.getByTestId("landing-suggestions")
    expect(container).toHaveClass("flex", "flex-col", "sm:flex-row", "sm:flex-wrap")
    for (const item of items) {
      expect(item).toHaveClass("h-[52px]", "w-full", "sm:w-auto", "rounded-card", "px-4")
      expect(item.tagName).toBe("BUTTON")
      expect(item.getAttribute("type")).toBe("button")
    }
  })

  it("tapping a suggestion fills the draft, focuses the textarea, and sends nothing", async () => {
    const user = userEvent.setup()
    state.sessions = [session({ id: "s1", title: "Plan the release", updated: 10 })]
    renderLanding()

    await user.click(await screen.findByTestId("landing-suggestion"))

    await waitFor(() => expect(textarea()).toHaveValue("Plan the release"))
    expect(document.activeElement).toBe(textarea())
    // The share-arrival announcement (#86) is keyed to the share handoff
    // only: a suggestion fill must stay silent in the live region.
    expect(screen.getByTestId("share-arrival-announcement").textContent).toBe("")
    expect(readDraft(NEW_DRAFT_KEY)).toBe("Plan the release")
    // Nothing was created or sent: the create call behind LandingPage's
    // send path was never invoked and we are still on the landing route.
    expect(state.create).not.toHaveBeenCalled()
    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument()
  })

  it("Enter on a suggestion fills the draft natively and keeps it editable", async () => {
    const user = userEvent.setup()
    state.sessions = [session({ id: "s1", title: "Keyboard topic", updated: 10 })]
    renderLanding()

    const chip = await screen.findByTestId("landing-suggestion")
    chip.focus()
    await user.keyboard("{Enter}")

    await waitFor(() => expect(textarea()).toHaveValue("Keyboard topic"))
    expect(document.activeElement).toBe(textarea())
    expect(state.create).not.toHaveBeenCalled()

    await user.type(textarea(), " plus more")
    expect(textarea()).toHaveValue("Keyboard topic plus more")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("refilling with the text the draft already holds keeps typing order (verifier M1)", async () => {
    const user = userEvent.setup()
    state.sessions = [session({ id: "s1", title: "Keyboard topic", updated: 10 })]
    // The persisted landing draft already contains the suggestion text, so
    // the fill changes no value: no caret may be parked for later.
    writeDraft(NEW_DRAFT_KEY, "Keyboard topic")
    renderLanding()

    await user.click(await screen.findByTestId("landing-suggestion"))
    await waitFor(() => expect(textarea()).toHaveValue("Keyboard topic"))
    expect(document.activeElement).toBe(textarea())

    await user.type(textarea(), "ab")
    expect(textarea()).toHaveValue("Keyboard topicab")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("gives each suggestion a full accessible name containing its visible title (en + de)", async () => {
    state.sessions = [session({ id: "s1", title: "Recent topic", updated: 10 })]

    const english = renderLanding("en")
    const enButton = await screen.findByRole("button", {
      name: "Use suggested message: Recent topic",
    })
    expect(enButton).toHaveTextContent("Recent topic")
    english.unmount()

    renderLanding("de")
    const deButton = await screen.findByRole("button", {
      name: "Vorgeschlagene Nachricht verwenden: Recent topic",
    })
    expect(deButton).toHaveTextContent("Recent topic")
  })
})
