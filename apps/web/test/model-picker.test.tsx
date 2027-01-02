import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { FAVORITES_STORAGE_KEY } from "../src/chat/favorites"
import { ModelSelect } from "../src/chat/ModelPicker"
import { I18nProvider } from "../src/i18n/provider"
import { CATALOGUE } from "./model-fixtures"

function wrap(children: ReactNode, catalogue = CATALOGUE) {
  return render(
    <I18nProvider initialLocale="en">
      <CompletionProvider catalogue={catalogue}>{children}</CompletionProvider>
    </I18nProvider>,
  )
}

beforeEach(() => window.localStorage.clear())
afterEach(() => window.localStorage.clear())

describe("model combobox", () => {
  it("groups options by provider and exposes capability badges", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))

    const menu = screen.getByTestId("model-menu")
    expect(within(menu).getByText("OpenAI")).toBeInTheDocument()
    expect(within(menu).getByText("Fake Provider")).toBeInTheDocument()
    expect(within(menu).getByText("Local Models")).toBeInTheDocument()
    expect(within(menu).getByRole("menuitem", { name: /GPT X: Default/ })).toBeInTheDocument()
    expect(within(menu).getAllByRole("img", { name: "Tools" }).length).toBeGreaterThan(0)
    expect(within(menu).getAllByRole("img", { name: "Reasoning" }).length).toBeGreaterThan(0)
    expect(within(menu).getAllByRole("img", { name: "Image input" }).length).toBeGreaterThan(0)
    expect(within(menu).getByText("Deprecated")).toBeInTheDocument()
    // The context window is part of the contract and visible per row.
    expect(within(menu).getAllByText("128k").length).toBeGreaterThan(0)
  })

  it("filters by model name, stable model ID and provider name", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))
    const search = screen.getByTestId("model-search")

    await user.type(search, "phi")
    expect(screen.queryByRole("menuitem", { name: /GPT X/ })).not.toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: /Phi Local/ })).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "fake provider")
    expect(screen.queryByRole("menuitem", { name: /GPT X/ })).not.toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: /Fake Echo/ })).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "local/phi")
    expect(screen.queryByRole("menuitem", { name: /Fake Echo/ })).not.toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: /Phi Local/ })).toBeInTheDocument()
  })

  it("keeps otherwise identical provider names distinguishable while searching", async () => {
    const user = userEvent.setup()
    const first = CATALOGUE.models[0]!
    wrap(<ModelSelect />, { ...CATALOGUE, models: [...CATALOGUE.models, { ...first, id: "other/gpt-x", providerID: "other" }] })
    await user.click(screen.getByTestId("model-select"))
    expect(screen.getByText("OpenAI (openai)")).toBeInTheDocument()
    expect(screen.getByText("OpenAI (other)")).toBeInTheDocument()
    await user.type(screen.getByTestId("model-search"), "other/gpt-x")
    expect(screen.queryByText("OpenAI (openai)")).not.toBeInTheDocument()
    expect(screen.getByText("OpenAI (other)")).toBeInTheDocument()
  })

  it("shows but cannot newly select explicitly unconfigured models or their favorites", async () => {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([{ model: "fake/echo", variant: null }]))
    const user = userEvent.setup()
    wrap(<ModelSelect />, { ...CATALOGUE, models: CATALOGUE.models.map((m) =>
      m.id === "fake/echo" ? { ...m, configured: false } : m) })
    await user.click(screen.getByTestId("model-select"))
    const rows = screen.getAllByRole("menuitem", { name: /Fake Echo.*Not configured on host/ })
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row).toBeDisabled()
    expect(screen.getByRole("menuitem", { name: /Phi Local/ })).toBeEnabled()
    expect(window.localStorage.getItem(COMPLETION_STORAGE_KEY)).toBeNull()
  })

  it("offers variants as a second level and applies the chosen one", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))

    expect(screen.getByRole("menuitem", { name: /GPT X: fast/ })).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: /GPT X: slow/ })).toBeInTheDocument()
    await user.click(screen.getByRole("menuitem", { name: /GPT X: slow/ }))

    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      model: "gpt-x", variant: "slow",
    })
    expect(screen.getByTestId("model-select")).toHaveTextContent("GPT X: slow")
    expect(screen.queryByTestId("model-menu")).not.toBeInTheDocument()
  })

  it("is keyboard reachable with arrows and closes on Escape", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    // Arrow-down on the closed trigger opens the menu; the next one focuses
    // the first selectable row.
    screen.getByTestId("model-select").focus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("model-menu")).toBeInTheDocument()
    screen.getByTestId("model-search").focus()

    await user.keyboard("{ArrowDown}")
    expect(document.activeElement).toHaveAttribute("data-testid", "model-option")
    await user.keyboard("{ArrowDown}")
    expect(document.activeElement).toHaveTextContent(/GPT X: fast/)
    await user.keyboard("{Enter}")
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      model: "gpt-x", variant: "fast",
    })

    await user.click(screen.getByTestId("model-select"))
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("model-menu")).not.toBeInTheDocument()
    expect(document.activeElement).toHaveAttribute("data-testid", "model-select")
  })

  it("pins a starred model to the top and removes it with one click", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))

    await user.click(
      screen.getByRole("button", { name: "Add Fake Echo to favorites" }),
    )
    const menu = screen.getByTestId("model-menu")
    expect(within(menu).getAllByTestId("model-option")[0]).toHaveTextContent("Fake Echo")
    expect(JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) ?? "[]")).toEqual([
      { model: "fake/echo", variant: null },
    ])

    // The pinned copy and the full-catalogue copy both offer removal.
    await user.click(
      screen.getAllByRole("button", { name: "Remove Fake Echo from favorites" })[0]!,
    )
    expect(JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) ?? "[]")).toEqual([])
    expect(within(menu).queryByText("Favorites")).not.toBeInTheDocument()
  })

  it("stars a model and one of its variants separately", async () => {
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))
    await user.click(
      screen.getByRole("button", { name: "Add GPT X: slow to favorites" }),
    )
    expect(JSON.parse(window.localStorage.getItem(FAVORITES_STORAGE_KEY) ?? "[]")).toEqual([
      { model: "gpt-x", variant: "slow" },
    ])
    expect(screen.getByRole("button", { name: "Add GPT X: Default to favorites" })).toBeInTheDocument()
  })

  it("shows a vanished favourite as stale and refuses to select it", async () => {
    window.localStorage.setItem(
      FAVORITES_STORAGE_KEY,
      JSON.stringify([{ model: "gone/model", variant: "fast" }]),
    )
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))

    const row = screen.getByRole("menuitem", { name: /gone\/model: fast/ })
    expect(row).toBeDisabled()
    expect(screen.getByText("Stale")).toBeInTheDocument()
    await user.click(row)
    expect(window.localStorage.getItem(COMPLETION_STORAGE_KEY)).toBeNull()
  })

  it("keeps a favourite pinned after a fresh mount", async () => {
    window.localStorage.setItem(
      FAVORITES_STORAGE_KEY,
      JSON.stringify([{ model: "local/phi", variant: null }]),
    )
    const user = userEvent.setup()
    wrap(<ModelSelect />)
    await user.click(screen.getByTestId("model-select"))

    expect(screen.getByText("Favorites")).toBeInTheDocument()
    expect(screen.getAllByTestId("model-option")[0]!).toHaveTextContent("Phi Local")
    await user.click(screen.getAllByTestId("model-option")[0]!)
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      model: "local/phi",
    })
  })
})
