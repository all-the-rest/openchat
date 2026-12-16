import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { AgentInstructionsEditor } from "../src/settings/AgentInstructionsEditor"
import { RulesEditor } from "../src/settings/RulesEditor"

const mocks = vi.hoisted(() => ({
  agents: vi.fn(),
  agentInstructions: vi.fn(),
  listRules: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function wrap(children: ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter>{children}</MemoryRouter>
    </I18nProvider>,
  )
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset()
})

describe("editor retry focus (#78 mini round, F1)", () => {
  it("instructions retry: failure-again refocuses Retry, success lands on the heading", async () => {
    const user = userEvent.setup()
    mocks.agents
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
      .mockResolvedValue([{ id: "build", name: "Build" }])
    mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
    wrap(<AgentInstructionsEditor />)

    const retry = await screen.findByTestId("instructions-retry")
    expect(retry).toHaveClass("min-h-11")
    await user.click(retry)
    // Failure-again: the restored Retry receives focus (displaced-only
    // settle from the parked status region), not <body>.
    await waitFor(() => expect(screen.getByTestId("instructions-retry")).toHaveFocus())
    expect(screen.getByTestId("instructions-retry")).toHaveClass("min-h-11")

    await user.click(screen.getByTestId("instructions-retry"))
    expect(await screen.findByTestId("instructions-text")).toBeVisible()
    // Success: Retry unmounted, focus settles on the editor heading.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Custom instructions for build", level: 4 }),
      ).toHaveFocus(),
    )
  })

  it("rules retry: failure-again refocuses Retry, success lands on the heading", async () => {
    const user = userEvent.setup()
    mocks.listRules
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("still offline"))
      .mockResolvedValue([])
    wrap(<RulesEditor />)

    const retry = await screen.findByTestId("rules-retry")
    expect(retry).toHaveClass("min-h-11")
    await user.click(retry)
    await waitFor(() => expect(screen.getByTestId("rules-retry")).toHaveFocus())
    expect(screen.getByTestId("rules-retry")).toHaveClass("min-h-11")

    await user.click(screen.getByTestId("rules-retry"))
    expect(await screen.findByText("No custom rules yet.")).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Custom rules", level: 4 })).toHaveFocus(),
    )
  })
})
