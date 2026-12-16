import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { I18nProvider } from "../src/i18n/provider"
import { AgentInstructionsEditor } from "../src/settings/AgentInstructionsEditor"
import { RulesEditor } from "../src/settings/RulesEditor"

const mocks = vi.hoisted(() => ({
  agents: vi.fn(),
  agentInstructions: vi.fn(),
  putAgentInstructions: vi.fn(),
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function wrap(children: React.ReactNode) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter>{children}</MemoryRouter>
    </I18nProvider>,
  )
}

/** Starts a save whose PUT stays held until the test resolves it. */
async function startHeldSave(withElsewhere = false) {
  const user = userEvent.setup()
  let resolvePut: (value: { agent: string; instructions: string }) => void = () => {}
  mocks.putAgentInstructions.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolvePut = resolve
      }),
  )
  mocks.agentInstructions
    .mockResolvedValueOnce({ agent: "build", instructions: "Original." })
    .mockResolvedValue({ agent: "build", instructions: "Changed." })
  wrap(
    withElsewhere ? (
      <>
        <button type="button" data-testid="elsewhere">
          Elsewhere
        </button>
        <AgentInstructionsEditor />
      </>
    ) : (
      <AgentInstructionsEditor />
    ),
  )
  const text = await screen.findByTestId("instructions-text")
  await user.type(text, " More.")
  await user.click(screen.getByTestId("instructions-save"))
  expect(text).toBeDisabled()
  return { user, text, resolvePut }
}

const RULE = {
  id: "rule_1",
  actionPattern: { tool: "write_file", resource: "notes.md" },
  mode: "ask" as const,
  createdAt: 1,
  updatedAt: 1,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.agents.mockResolvedValue([{ id: "build", name: "Build" }])
})

describe("custom instructions editor", () => {
  it("loads, tracks dirty state, saves and re-reads the stored text", async () => {
    const user = userEvent.setup()
    mocks.agentInstructions
      .mockResolvedValueOnce({ agent: "build", instructions: "Be concise." })
      .mockResolvedValue({ agent: "build", instructions: "Be concise. Show paths." })
    mocks.putAgentInstructions.mockResolvedValue({
      agent: "build",
      instructions: "Be concise. Show paths.",
    })
    wrap(<AgentInstructionsEditor />)

    const text = await screen.findByTestId("instructions-text")
    expect(text).toHaveValue("Be concise.")
    expect(screen.getByTestId("instructions-save")).toBeDisabled()

    await user.clear(text)
    await user.type(text, "Show paths.")
    expect(screen.getByTestId("instructions-save")).toBeEnabled()
    await user.click(screen.getByTestId("instructions-save"))

    expect(mocks.putAgentInstructions).toHaveBeenCalledWith("build", "Show paths.")
    expect(await screen.findByText("Saved.")).toBeVisible()
    expect(text).toHaveValue("Be concise. Show paths.")
    await waitFor(() => expect(text).toHaveFocus())
  })

  it("cancel restores the loaded text", async () => {
    const user = userEvent.setup()
    mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "Original." })
    wrap(<AgentInstructionsEditor />)
    const text = await screen.findByTestId("instructions-text")
    await user.clear(text)
    await user.type(text, "Changed.")
    await user.click(screen.getByTestId("instructions-cancel"))
    expect(text).toHaveValue("Original.")
    await waitFor(() => expect(text).toHaveFocus())
  })

  it("lands focus on the textarea after a held save settles", async () => {
    const { text, resolvePut } = await startHeldSave()
    await act(async () => {
      resolvePut({ agent: "build", instructions: "Changed." })
    })
    expect(await screen.findByText("Saved.")).toBeVisible()
    await waitFor(() => expect(text).toHaveFocus())
  })

  it("does not steal focus placed elsewhere while a save is in flight", async () => {
    const { user, text, resolvePut } = await startHeldSave(true)
    await user.click(screen.getByTestId("elsewhere"))
    expect(screen.getByTestId("elsewhere")).toHaveFocus()
    await act(async () => {
      resolvePut({ agent: "build", instructions: "Changed." })
    })
    expect(await screen.findByText("Saved.")).toBeVisible()
    expect(screen.getByTestId("elsewhere")).toHaveFocus()
    expect(text).not.toHaveFocus()
  })

  it("enforces the 8000-character cap client-side", async () => {
    mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
    wrap(<AgentInstructionsEditor />)
    const text = await screen.findByTestId("instructions-text")
    fireEvent.change(text, { target: { value: "x".repeat(8001) } })
    const error = screen.getByText(/Instructions are too long/)
    expect(error).toBeVisible()
    expect(text).toHaveAttribute("aria-invalid", "true")
    expect(text.getAttribute("aria-describedby")).toContain(error.id)
    expect(screen.getByTestId("instructions-save")).toBeDisabled()
  })

  it("retry actually reloads the agent catalogue after a failed load", async () => {
    const user = userEvent.setup()
    mocks.agents
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([{ id: "build", name: "Build" }])
    mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
    wrap(<AgentInstructionsEditor />)
    await user.click(await screen.findByTestId("instructions-retry"))
    expect(await screen.findByTestId("instructions-text")).toBeVisible()
    expect(mocks.agents.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it("shows an empty state instead of loading forever when no agents exist", async () => {
    mocks.agents.mockResolvedValue([])
    wrap(<AgentInstructionsEditor />)
    expect(await screen.findByTestId("instructions-no-agents")).toHaveTextContent(
      "No agents are available on this host.",
    )
    expect(screen.queryByText("Loading…")).toBeNull()
  })

  it("distinguishes a saved write whose re-read failed", async () => {
    const user = userEvent.setup()
    mocks.agentInstructions
      .mockResolvedValueOnce({ agent: "build", instructions: "Original." })
      .mockRejectedValueOnce(new Error("offline"))
    mocks.putAgentInstructions.mockResolvedValue({ agent: "build", instructions: "Changed." })
    wrap(<AgentInstructionsEditor />)
    const text = await screen.findByTestId("instructions-text")
    await user.clear(text)
    await user.type(text, "Changed.")
    await user.click(screen.getByTestId("instructions-save"))
    expect(
      await screen.findByText("Saved, but the current instructions couldn't be reloaded."),
    ).toBeVisible()
    await waitFor(() => expect(text).toHaveFocus())
  })

  it("names the retry wait when saving is throttled", async () => {
    const user = userEvent.setup()
    mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "Original." })
    mocks.putAgentInstructions.mockRejectedValue(new ApiError(429, "slow", "throttled", 7))
    wrap(<AgentInstructionsEditor />)
    const text = await screen.findByTestId("instructions-text")
    await user.type(text, " More.")
    await user.click(screen.getByTestId("instructions-save"))
    expect(await screen.findByText(/try again in 7 seconds/)).toBeVisible()
  })

  it("withdraws the form on a learned 501 (live host)", async () => {
    mocks.agentInstructions.mockRejectedValue(new ApiError(501, "unsupported", "unsupported"))
    wrap(<AgentInstructionsEditor />)
    expect(await screen.findByTestId("instructions-unsupported")).toHaveTextContent(
      "Custom instructions are not available on this host.",
    )
    expect(screen.queryByTestId("instructions-text")).toBeNull()
  })
})

describe("custom rules editor", () => {
  it("lists rules with their backend mode label", async () => {
    mocks.listRules.mockResolvedValue([RULE])
    wrap(<RulesEditor />)
    const row = await screen.findByTestId("rule-row")
    expect(row).toHaveTextContent("write_file")
    expect(row).toHaveTextContent("Ask first (ask)")
  })

  it("creates a rule with the chosen mode and re-reads the list", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValueOnce([]).mockResolvedValue([RULE])
    mocks.createRule.mockResolvedValue(RULE)
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")

    await user.type(screen.getByTestId("rule-tool"), "write_file")
    await user.type(screen.getByTestId("rule-resource"), " notes.md ")
    await user.type(screen.getByTestId("rule-note"), " keep ")
    await user.selectOptions(screen.getByTestId("rule-mode"), "handoff")
    expect(screen.getByText("Matching actions are handed off to you and not executed.")).toBeVisible()
    await user.click(screen.getByTestId("rule-save"))

    expect(mocks.createRule).toHaveBeenCalledWith({
      actionPattern: { tool: "write_file", resource: "notes.md" },
      mode: "handoff",
      note: "keep",
    })
    expect(await screen.findByTestId("rule-row")).toBeVisible()
  })

  it("requires a tool before saving", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([])
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")
    const tool = screen.getByTestId("rule-tool")
    expect(tool).toHaveAttribute("aria-required", "true")
    await user.click(screen.getByTestId("rule-save"))
    expect(await screen.findByText("Enter a tool name.")).toBeVisible()
    expect(tool).toHaveAttribute("aria-invalid", "true")
    await waitFor(() => expect(tool).toHaveFocus())
    expect(mocks.createRule).not.toHaveBeenCalled()
  })

  it("edits a rule through the same form", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([RULE])
    mocks.updateRule.mockResolvedValue({ ...RULE, mode: "auto" })
    wrap(<RulesEditor />)
    await screen.findByTestId("rule-row")

    await user.click(screen.getByTestId("rule-edit"))
    expect(screen.getByTestId("rule-tool")).toHaveValue("write_file")
    await waitFor(() => expect(screen.getByTestId("rule-tool")).toHaveFocus())
    await user.selectOptions(screen.getByTestId("rule-mode"), "auto")
    expect(screen.getByText(/Pattern: write_file · notes\.md/)).toBeVisible()
    await user.click(screen.getByTestId("rule-save"))

    expect(mocks.updateRule).toHaveBeenCalledWith("rule_1", {
      actionPattern: { tool: "write_file", resource: "notes.md" },
      mode: "auto",
      note: null,
    })
  })

  it("deletes only after the inline confirmation", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValueOnce([RULE]).mockResolvedValue([])
    mocks.deleteRule.mockResolvedValue(undefined)
    wrap(<RulesEditor />)
    await screen.findByTestId("rule-row")

    await user.click(screen.getByTestId("rule-delete"))
    expect(screen.getByTestId("rule-delete-confirm")).toBeVisible()
    await waitFor(() => expect(screen.getByTestId("rule-delete-cancel")).toHaveFocus())
    expect(mocks.deleteRule).not.toHaveBeenCalled()
    await user.click(screen.getByTestId("rule-delete-confirm-button"))
    expect(mocks.deleteRule).toHaveBeenCalledWith("rule_1")
    expect(await screen.findByText("No custom rules yet.")).toBeVisible()
  })

  it("returns focus to the row Delete button when the delete confirm is cancelled", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([RULE])
    wrap(<RulesEditor />)
    await screen.findByTestId("rule-row")
    await user.click(screen.getByTestId("rule-delete"))
    await waitFor(() => expect(screen.getByTestId("rule-delete-cancel")).toHaveFocus())
    await user.click(screen.getByTestId("rule-delete-cancel"))
    await waitFor(() => expect(screen.getByTestId("rule-delete")).toHaveFocus())
    expect(mocks.deleteRule).not.toHaveBeenCalled()
  })

  it("focuses the next row Delete button after a confirmed removal", async () => {
    const user = userEvent.setup()
    const second = { ...RULE, id: "rule_2", actionPattern: { tool: "read_file" } }
    mocks.listRules.mockResolvedValueOnce([RULE, second]).mockResolvedValue([second])
    mocks.deleteRule.mockResolvedValue(undefined)
    wrap(<RulesEditor />)
    await screen.findAllByTestId("rule-row")
    await user.click(screen.getAllByTestId("rule-delete")[0]!)
    await user.click(screen.getByTestId("rule-delete-confirm-button"))
    expect(await screen.findByText("read_file")).toBeVisible()
    await waitFor(() => expect(screen.getByTestId("rule-delete")).toHaveFocus())
  })

  it("returns focus to the row Edit button when editing is cancelled", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([RULE])
    wrap(<RulesEditor />)
    await screen.findByTestId("rule-row")
    await user.click(screen.getByTestId("rule-edit"))
    await waitFor(() => expect(screen.getByTestId("rule-tool")).toHaveFocus())
    await user.click(screen.getByTestId("rule-cancel-edit"))
    await waitFor(() => expect(screen.getByTestId("rule-edit")).toHaveFocus())
  })

  it("ties a server-with-spaces error to the server field and focuses it", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([])
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")
    await user.type(screen.getByTestId("rule-tool"), "write_file")
    fireEvent.change(screen.getByTestId("rule-server"), { target: { value: "bad server" } })
    await user.click(screen.getByTestId("rule-save"))
    expect(await screen.findByText("Server must not contain spaces.")).toBeVisible()
    const server = screen.getByTestId("rule-server")
    expect(server).toHaveAttribute("aria-invalid", "true")
    await waitFor(() => expect(server).toHaveFocus())
    expect(mocks.createRule).not.toHaveBeenCalled()
  })

  it("warns that an auto rule without a resource matches any resource", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([])
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")
    await user.type(screen.getByTestId("rule-tool"), "write_file")
    await user.selectOptions(screen.getByTestId("rule-mode"), "auto")
    expect(screen.getByText(/Pattern: write_file/)).toBeVisible()
    expect(screen.getByText("With no resource, this auto rule matches any resource for the tool.")).toBeVisible()
  })

  it("reports a saved rule whose list re-read failed and still clears the draft", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline")).mockResolvedValue([RULE])
    mocks.createRule.mockResolvedValue(RULE)
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")
    await user.type(screen.getByTestId("rule-tool"), "write_file")
    await user.click(screen.getByTestId("rule-save"))
    expect(await screen.findByText("Saved, but the list couldn't be refreshed.")).toBeVisible()
    expect(screen.getByTestId("rule-tool")).toHaveValue("")
  })

  it("names the retry wait when saving a rule is throttled", async () => {
    const user = userEvent.setup()
    mocks.listRules.mockResolvedValue([])
    mocks.createRule.mockRejectedValue(new ApiError(429, "slow", "throttled", 9))
    wrap(<RulesEditor />)
    await screen.findByText("No custom rules yet.")
    await user.type(screen.getByTestId("rule-tool"), "write_file")
    await user.click(screen.getByTestId("rule-save"))
    expect(await screen.findByText(/try again in 9 seconds/)).toBeVisible()
  })

  it("withdraws the form on a learned 501 (live host)", async () => {
    mocks.listRules.mockRejectedValue(new ApiError(501, "unsupported", "unsupported"))
    wrap(<RulesEditor />)
    expect(await screen.findByTestId("rules-unsupported")).toHaveTextContent(
      "Custom rules are not available on this host.",
    )
    expect(screen.queryByTestId("rule-save")).toBeNull()
  })

  it("links to the per-server tool permissions in Apps", async () => {
    mocks.listRules.mockResolvedValue([])
    wrap(<RulesEditor />)
    const link = await screen.findByRole("link", {
      name: "Tool permissions per server live in Apps.",
    })
    expect(link).toHaveAttribute("href", "/apps")
  })
})
