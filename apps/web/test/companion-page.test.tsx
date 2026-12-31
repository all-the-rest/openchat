import type { Companion } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionPage } from "../src/companion/CompanionPage"
import { I18nProvider } from "../src/i18n/provider"

const harness = vi.hoisted(() => ({
  value: {
    companions: [] as Companion[],
    loading: true,
    failed: false,
    reload: vi.fn(),
  },
  chatProps: [] as Array<{ sessionID?: string; sessionActions?: string; header?: ReactNode }>,
}))

vi.mock("../src/companion/useCompanions", () => ({
  useCompanions: () => harness.value,
}))

vi.mock("../src/pages/ChatPage", () => ({
  ChatPage: (props: { sessionID?: string; sessionActions?: string; header?: ReactNode }) => {
    harness.chatProps.push(props)
    return <div data-testid="chat-for">{props.sessionID}</div>
  },
}))

function companion(overrides: Partial<Companion> = {}): Companion {
  return {
    id: "c1",
    agentID: "general",
    sessionID: "ses_1",
    displayName: "Mia",
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  }
}

function renderPage() {
  render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={["/agent/c1"]}>
        <Routes>
          <Route path="/agent/:companionId" element={<CompanionPage />} />
          <Route path="/" element={<p data-testid="home-page">home</p>} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

beforeEach(() => {
  harness.value = { companions: [], loading: true, failed: false, reload: vi.fn() }
  harness.chatProps = []
})

describe("companion conversation route", () => {
  it("shows an honest loading state until the record resolves", () => {
    renderPage()
    expect(screen.getByTestId("companion-page-loading")).toBeVisible()
    expect(screen.queryByTestId("chat-for")).toBeNull()
  })

  it("renders the chat for the Companion's long-lived session", () => {
    harness.value = {
      ...harness.value,
      loading: false,
      companions: [companion({ sessionID: "ses_long_lived" })],
    }
    renderPage()

    expect(screen.getByTestId("chat-for")).toHaveTextContent("ses_long_lived")
    expect(harness.chatProps[0]?.sessionActions).toBe("companion")
    // The Companion header cluster replaces the generic header content.
    expect(harness.chatProps[0]?.header).toBeTruthy()
    expect(screen.queryByText("companion chat")).toBeNull()
  })

  it("shows a not-found state for an unknown id, never a fake conversation", () => {
    harness.value = { ...harness.value, loading: false, companions: [] }
    renderPage()

    expect(screen.getByTestId("companion-page-missing")).toHaveTextContent("Companion not found")
    expect(screen.queryByTestId("chat-for")).toBeNull()
    expect(screen.getByRole("link", { name: "Start a new chat" })).toHaveAttribute("href", "/")
  })

  it("reports a failed read with a retry", async () => {
    harness.value = { ...harness.value, loading: false, failed: true }
    renderPage()

    expect(screen.getByTestId("companion-page-failed")).toHaveTextContent(
      "The Companion could not be loaded.",
    )
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(harness.value.reload).toHaveBeenCalledTimes(1)
  })
})
