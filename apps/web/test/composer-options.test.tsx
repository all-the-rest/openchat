import type { AgentInfo, ModelInfo } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Composer } from "../src/chat/Composer"
import { COMPLETION_STORAGE_KEY, CompletionProvider } from "../src/chat/completion"
import type { Completion } from "../src/chat/completion"
import { I18nProvider } from "../src/i18n/provider"
import { AGENTS, MODELS } from "./model-fixtures"

/** Reasoning support but no variants: no effort choice exists. */
const REASONING_NO_VARIANTS: ModelInfo = {
  id: "reason/no-variants",
  name: "Reason Only",
  providerID: "reason",
  providerName: "Reason Provider",
  variants: [],
  contextLimit: 32_000,
  capabilities: { tools: true, reasoning: true, image: false },
  status: "active",
}

interface RenderOptions {
  models?: ModelInfo[]
  agents?: AgentInfo[]
  initial?: Completion
  sessionID?: string
}

function renderComposer({ models = MODELS, agents = AGENTS, initial, sessionID }: RenderOptions = {}) {
  const onSend = vi.fn(async (_text: string): Promise<void> => undefined)
  render(
    <I18nProvider initialLocale="en">
      <CompletionProvider catalogue={{ models, agents }} initial={initial}>
        <Composer onSend={onSend} onStop={vi.fn()} running={false} sessionID={sessionID} />
      </CompletionProvider>
    </I18nProvider>,
  )
  return { onSend }
}

function storedChoice() {
  return JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")
}

beforeEach(() => window.localStorage.clear())
afterEach(() => window.localStorage.clear())

describe("composer options", () => {
  it("summarises the current model and agent at rest", () => {
    renderComposer({ initial: { model: "gpt-x", variant: "slow", agent: "build" } })

    expect(screen.getByTestId("composer-options-model")).toHaveTextContent("GPT X: slow")
    expect(screen.getByTestId("composer-options-agent")).toHaveTextContent("Build")
  })

  it("omits the agent from the summary when the host offers only one", () => {
    renderComposer({
      agents: [{ id: "general", name: "General" }],
      initial: { model: "gpt-x", variant: null, agent: null },
    })

    expect(screen.getByTestId("composer-options-model")).toHaveTextContent("GPT X")
    expect(screen.queryByTestId("composer-options-agent")).not.toBeInTheDocument()
  })

  it("keeps existing-session capabilities discoverable without model or agent choices", async () => {
    const user = userEvent.setup()
    renderComposer({ models: [], agents: [{ id: "general", name: "General" }], sessionID: "existing" })
    const options = screen.getByTestId("composer-options-trigger")
    expect(options).toHaveTextContent("Skills & MCPs")
    await user.click(options)
    expect(screen.getByTestId("session-capabilities-trigger")).toBeVisible()
    expect(screen.queryByTestId("model-select")).not.toBeInTheDocument()
    expect(screen.queryByTestId("agent-select")).not.toBeInTheDocument()
  })

  it("opens the existing pickers from the composer", async () => {
    const user = userEvent.setup()
    renderComposer({ initial: { model: "gpt-x", variant: null, agent: "build" } })

    await user.click(screen.getByTestId("composer-options-trigger"))

    const menu = screen.getByTestId("composer-options-menu")
    expect(menu).toBeInTheDocument()
    expect(screen.getByTestId("model-select")).toBeInTheDocument()
    expect(screen.getByTestId("agent-select")).toBeInTheDocument()
  })

  it("selecting a model updates the choice without sending or dropping the draft", async () => {
    const user = userEvent.setup()
    const { onSend } = renderComposer({
      initial: { model: "gpt-x", variant: null, agent: "build" },
    })
    const textarea = screen.getByTestId("composer")
    await user.type(textarea, "keep me")

    await user.click(screen.getByTestId("composer-options-trigger"))
    await user.click(screen.getByTestId("model-select"))
    await user.click(screen.getByRole("menuitem", { name: /Phi Local/ }))
    await user.selectOptions(screen.getByTestId("agent-select"), "plan")

    expect(onSend).not.toHaveBeenCalled()
    expect((textarea as HTMLTextAreaElement).value).toBe("keep me")
    expect(storedChoice()).toMatchObject({ model: "local/phi", agent: "plan" })
    expect(screen.getByTestId("composer-options-model")).toHaveTextContent("Phi Local")
  })

  it("keeps the draft editable while the options are open", async () => {
    const user = userEvent.setup()
    renderComposer({ initial: { model: "gpt-x", variant: null, agent: null } })
    const textarea = screen.getByTestId("composer")
    await user.type(textarea, "first")

    await user.click(screen.getByTestId("composer-options-trigger"))
    expect(textarea).toBeInTheDocument()
    expect(textarea).not.toBeDisabled()

    // Keyboard focus can return to the field without closing the panel, so
    // the draft stays editable while the choices are revealed.
    textarea.focus()
    await user.keyboard(" second")
    expect((textarea as HTMLTextAreaElement).value).toBe("first second")
    expect(screen.getByTestId("composer-options-menu")).toBeInTheDocument()
  })

  it("hides effort for a model without reasoning support", async () => {
    const user = userEvent.setup()
    renderComposer({ initial: { model: "fake/echo", variant: null, agent: null } })

    await user.click(screen.getByTestId("composer-options-trigger"))

    expect(screen.queryByTestId("effort-select")).not.toBeInTheDocument()
  })

  it("hides effort for a reasoning model that offers no variants", async () => {
    const user = userEvent.setup()
    renderComposer({
      models: [...MODELS, REASONING_NO_VARIANTS],
      initial: { model: REASONING_NO_VARIANTS.id, variant: null, agent: null },
    })

    await user.click(screen.getByTestId("composer-options-trigger"))

    expect(screen.queryByTestId("effort-select")).not.toBeInTheDocument()
  })

  it("offers effort for a reasoning model and applies the chosen variant", async () => {
    const user = userEvent.setup()
    const { onSend } = renderComposer({
      initial: { model: "gpt-x", variant: null, agent: null },
    })
    await user.click(screen.getByTestId("composer-options-trigger"))

    const effort = screen.getByTestId("effort-select")
    expect(effort).toBeInTheDocument()
    await user.selectOptions(effort, "slow")

    expect(onSend).not.toHaveBeenCalled()
    expect(storedChoice()).toMatchObject({ model: "gpt-x", variant: "slow" })
    expect(screen.getByTestId("composer-options-model")).toHaveTextContent("GPT X: slow")
  })

  it("resolves the host default model for the effort choice", async () => {
    const user = userEvent.setup()
    const hostDefault: ModelInfo = {
      ...MODELS[0]!,
      id: "default/reasoner",
      name: "Default Reasoner",
      default: true,
    }
    renderComposer({ models: [hostDefault, ...MODELS] })
    await user.click(screen.getByTestId("composer-options-trigger"))

    expect(screen.getByTestId("composer-options-model")).toHaveTextContent("Default Reasoner")
    await user.selectOptions(screen.getByTestId("effort-select"), "fast")
    expect(storedChoice()).toMatchObject({ model: "default/reasoner", variant: "fast" })
  })

  it("opens the model menu downward inside the scrollable options panel", async () => {
    const user = userEvent.setup()
    renderComposer({ initial: { model: "gpt-x", variant: null, agent: null } })

    await user.click(screen.getByTestId("composer-options-trigger"))
    const panel = screen.getByTestId("composer-options-menu")
    expect(panel.className).toContain("overflow-y-auto")
    await user.click(screen.getByTestId("model-select"))

    // An upward menu is clipped by the panel's scroll container (the e2e
    // click landed on the hero heading instead). Downward stays reachable.
    const menu = screen.getByTestId("model-menu")
    expect(menu.className).toContain("top-full")
    expect(menu.className).not.toContain("bottom-full")
    expect(panel.contains(menu)).toBe(true)
  })

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup()
    renderComposer({ initial: { model: "gpt-x", variant: null, agent: null } })
    const trigger = screen.getByTestId("composer-options-trigger")

    await user.click(trigger)
    expect(screen.getByTestId("composer-options-menu")).toBeInTheDocument()
    await user.keyboard("{Escape}")

    expect(screen.queryByTestId("composer-options-menu")).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
  })
})
