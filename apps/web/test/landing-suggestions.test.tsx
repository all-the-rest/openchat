import type { ModelInfo, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, useCompletion } from "../src/chat/completion"
import { NEW_DRAFT_KEY, readDraft, writeDraft } from "../src/chat/drafts"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { reportNetworkFailure, reportNetworkSuccess } from "../src/pwa/offline"
import { LandingPage } from "../src/pages/LandingPage"
import { LandingSuggestions, landingSuggestionTitles } from "../src/pages/LandingSuggestions"

const state = vi.hoisted(() => ({
  sessions: [] as SessionInfo[],
  modelList: [] as ModelInfo[],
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
  info: vi.fn(async () => ({})),
}))

vi.mock("../src/api/client", () => ({
  api: {
    info: state.info,
    models: vi.fn(async () => state.modelList),
    agents: vi.fn(async () => []),
    providers: vi.fn(async () => []),
    providerStatus: vi.fn(async () => ({ models: state.modelList })),
  },
}))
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

/** Flips the completion catalogue through the provider's own refresh path. */
function CatalogueProbe() {
  const completion = useCompletion()
  return (
    <button type="button" data-testid="catalogue-refresh" onClick={() => void completion.refreshModels()}>
      refresh catalogue
    </button>
  )
}

function renderGatedLanding() {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={["/"]}>
        <SurfaceProvider>
          <CompletionProvider>
            <Routes>
              <Route path="/" element={<LandingPage />} />
            </Routes>
            <CatalogueProbe />
          </CompletionProvider>
        </SurfaceProvider>
      </MemoryRouter>
    </I18nProvider>,
  )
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
  window.localStorage.clear()
  state.sessions = []
  state.modelList = []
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
    expect(
      screen
        .getAllByTestId("rune-surface")
        .find((element) => element.getAttribute("data-rune-island") === "openchat-chat-hero"),
    ).toBeDefined()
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

  it("keeps the full long title available when the label truncates (#103 a11y)", async () => {
    const longTitle = "Quarterly planning for the northern region launch window"
    state.sessions = [session({ id: "s1", title: longTitle, updated: 10 })]
    renderLanding()

    const chip = await screen.findByTestId("landing-suggestion")
    // Accessible name carries the title (existing pin); the visible span
    // also carries it as a tooltip so same-prefix titles stay tellable
    // apart without changing the fixed-height row geometry.
    expect(chip).toHaveAttribute("aria-label", `Use suggested message: ${longTitle}`)
    expect(chip.querySelector("span[title]")).toHaveAttribute("title", longTitle)
    expect(chip.querySelector("span")).toHaveClass("truncate")
  })

  it("does not re-apply a consumed suggestion fill when the first-run gate remounts the composer (#103)", async () => {
    // Consume-once (#103): the gated probe clears the fill nonce when the
    // gate swaps the subtree out, so the remounted Composer reads the
    // persisted (edited) draft instead of the stale suggestion.
    state.sessions = [session({ id: "s1", title: "Plan the release", updated: 10 })]
    state.modelList = [MODEL]
    const user = userEvent.setup()
    renderGatedLanding()

    await user.click(await screen.findByTestId("landing-suggestion"))
    await waitFor(() => expect(textarea()).toHaveValue("Plan the release"))
    await user.type(textarea(), " edited")
    expect(textarea()).toHaveValue("Plan the release edited")

    // Gate on: empty catalogue swaps composer + suggestions for the card.
    state.modelList = []
    await user.click(screen.getByTestId("catalogue-refresh"))
    expect(await screen.findByTestId("first-run-card")).toBeInTheDocument()
    expect(screen.queryByTestId("composer")).not.toBeInTheDocument()

    // Gate off: settle past the remounted composer's passive fill effect
    // (which already shows the persisted draft at first paint) before
    // asserting, so a stale refill cannot hide in that window.
    state.modelList = [MODEL]
    await user.click(screen.getByTestId("catalogue-refresh"))
    await waitFor(() => expect(textarea()).toBeInTheDocument())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(textarea()).toHaveValue("Plan the release edited")
    expect(readDraft(NEW_DRAFT_KEY)).toBe("Plan the release edited")
    expect(state.create).not.toHaveBeenCalled()
  })

  it("keeps suggestions inert while a create is in flight, so the fill cannot be lost on settle (#103)", async () => {
    let releaseCreate!: (session: { id: string }) => void
    state.create.mockImplementationOnce(
      () =>
        new Promise<{ id: string }>((resolve) => {
          releaseCreate = resolve
        }) as never,
    )
    state.sessions = [session({ id: "s1", title: "Plan the release", updated: 10 })]
    const user = userEvent.setup()
    renderLanding()

    await user.type(await screen.findByTestId("composer"), "hello")
    await user.click(screen.getByTestId("send"))
    const chip = await screen.findByTestId("landing-suggestion")
    await waitFor(() => expect(chip).toHaveAttribute("aria-disabled", "true"))
    expect(textarea()).toBeDisabled()

    // A tap during the flight changes nothing: not the field, not the
    // stored draft the settle would clear-and-navigate away from.
    await user.click(chip)
    expect(textarea()).toHaveValue("hello")
    expect(readDraft(NEW_DRAFT_KEY)).toBe("hello")

    await act(async () => releaseCreate({ id: "ses_new" }))
    // Sent draft cleared as before; exactly one session was created.
    await waitFor(() => expect(screen.queryByTestId("composer")).not.toBeInTheDocument())
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(readDraft(NEW_DRAFT_KEY)).toBe("")
  })

  it("disables suggestions offline without stealing focus, and fills again when back (#103)", async () => {
    state.sessions = [session({ id: "s1", title: "Plan the release", updated: 10 })]
    const user = userEvent.setup()
    renderLanding()

    const chip = await screen.findByTestId("landing-suggestion")
    chip.focus()
    expect(chip).toHaveFocus()

    act(() => reportNetworkFailure())
    await waitFor(() => expect(chip).toHaveAttribute("aria-disabled", "true"))
    // aria-disabled keeps the chip focusable: focus is not silently lost
    // when the offline state flips under it.
    expect(chip).toHaveFocus()
    await user.keyboard("{Enter}")
    expect(textarea()).toHaveValue("")
    expect(state.create).not.toHaveBeenCalled()

    act(() => reportNetworkSuccess())
    await waitFor(() => expect(chip).not.toHaveAttribute("aria-disabled"))
    await user.keyboard("{Enter}")
    await waitFor(() => expect(textarea()).toHaveValue("Plan the release"))
    expect(state.create).not.toHaveBeenCalled()
  })

  it("renders chips inert (aria-disabled, click is a no-op) when disabled directly", async () => {
    const onSelect = vi.fn()
    render(
      <I18nProvider initialLocale="en">
        <LandingSuggestions
          sessions={[session({ id: "s1", title: "Recent topic", updated: 10 })]}
          onSelect={onSelect}
          disabled
        />
      </I18nProvider>,
    )
    const user = userEvent.setup()
    const chip = await screen.findByTestId("landing-suggestion")
    expect(chip).toHaveAttribute("aria-disabled", "true")
    await user.click(chip)
    expect(onSelect).not.toHaveBeenCalled()
  })
})
