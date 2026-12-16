import type { ModelInfo, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SurfaceProvider } from "../src/code/SurfaceProvider"
import { I18nProvider } from "../src/i18n/provider"
import { reportNetworkFailure } from "../src/pwa/offline"
import { LandingPage } from "../src/pages/LandingPage"

/**
 * A3/A5 pins for the suggestion chips, split from
 * `landing-suggestions.test.tsx` (at the 400-line gate): the disabled
 * reason must be reachable by assistive tech, not just dimmed, and the
 * full long title rides on the focusable button itself.
 */

const state = vi.hoisted(() => ({
  sessions: [] as SessionInfo[],
  create: vi.fn(async () => ({ id: "ses_new" })),
}))

vi.mock("../src/api/client", () => ({
  api: {
    info: vi.fn(async () => ({ code: { configured: true, expectedVersion: "2" } })),
    models: vi.fn(async () => [] as ModelInfo[]),
    agents: vi.fn(async () => []),
    providers: vi.fn(async () => []),
    providerStatus: vi.fn(async () => ({ models: [] as ModelInfo[] })),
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

function renderLanding() {
  return render(
    <I18nProvider initialLocale="en">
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

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  state.sessions = []
  state.create.mockReset()
  state.create.mockResolvedValue({ id: "ses_new" } as never)
})

describe("suggestion chip disabled reason (A3) and button title (A5)", () => {
  it("carries the full title on the focusable button as well as the truncated span", async () => {
    const longTitle = "Quarterly planning for the northern region launch window"
    state.sessions = [session({ id: "s1", title: longTitle, updated: 10 })]
    renderLanding()

    const chip = await screen.findByTestId("landing-suggestion")
    // A5: `title` on the button itself (the element keyboard focus lands
    // on), the span tooltip from #103 stays, and the accessible name is
    // unchanged.
    expect(chip).toHaveAttribute("title", longTitle)
    expect(chip.querySelector("span[title]")).toHaveAttribute("title", longTitle)
    expect(chip).toHaveAttribute("aria-label", `Use suggested message: ${longTitle}`)
    // Enabled: no describedby needed.
    expect(chip).not.toHaveAttribute("aria-describedby")
  })

  it("describes a creating-disabled chip with the sr-only Sending status", async () => {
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

    expect(chip).toHaveAttribute("aria-describedby", "landing-creating-status")
    const reason = document.getElementById("landing-creating-status")
    expect(reason).not.toBeNull()
    expect(reason).toHaveTextContent("Sending…")

    await act(async () => releaseCreate({ id: "ses_new" }))
    await waitFor(() => expect(screen.queryByTestId("composer")).not.toBeInTheDocument())
  })

  it("describes an offline-disabled chip with the composer's existing offline hint", async () => {
    state.sessions = [session({ id: "s1", title: "Plan the release", updated: 10 })]
    renderLanding()

    const chip = await screen.findByTestId("landing-suggestion")
    act(() => reportNetworkFailure())
    await waitFor(() => expect(chip).toHaveAttribute("aria-disabled", "true"))

    expect(chip).toHaveAttribute("aria-describedby", "offline-composer-hint")
    const reason = document.getElementById("offline-composer-hint")
    expect(reason).not.toBeNull()
    expect(reason?.textContent?.trim()).not.toBe("")
    // The same element already explains the disabled send button.
    expect(screen.getByTestId("send")).toHaveAttribute(
      "aria-describedby",
      expect.stringContaining("offline-composer-hint"),
    )
  })
})
