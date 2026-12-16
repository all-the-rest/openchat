import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NEW_DRAFT_KEY, readDraft } from "../src/chat/drafts"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { LandingPage } from "../src/pages/LandingPage"
import { SharePage } from "../src/pages/SharePage"

const state = vi.hoisted(() => ({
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
    sessions: [],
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

function renderShare(entry: string) {
  return render(
    <I18nProvider initialLocale="en">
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

const textarea = () => screen.getByTestId("composer") as HTMLTextAreaElement

beforeEach(() => {
  window.sessionStorage.clear()
  state.create.mockClear()
})

describe("share target landing route (#86)", () => {
  it("fills the landing composer with the composed draft, scrubs the URL/state and never sends", async () => {
    const user = userEvent.setup()
    renderShare("/share?title=Hello&text=one+two&url=https%3A%2F%2Fexample.com%2Fa")

    await waitFor(() => expect(textarea()).toHaveValue("Hello\n\none two\n\nhttps://example.com/a"))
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
})
