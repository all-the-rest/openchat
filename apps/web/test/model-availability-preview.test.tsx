import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { ModelAvailabilityPreview } from "../src/settings/ModelAvailabilityPreview"
import { MODELS } from "./model-fixtures"

function mount(models = MODELS) {
  return render(<I18nProvider initialLocale="en"><ModelAvailabilityPreview models={models} /></I18nProvider>)
}
function result(id: string) {
  const row = screen.getAllByTestId("model-rule-result").find((element) => element.textContent?.includes(id))
  expect(row).toBeDefined()
  return within(row!)
}

describe("local model availability sandbox", () => {
  it("previews provider-qualified exact and broad rules without applying them", async () => {
    const user = userEvent.setup()
    const fetch = vi.spyOn(globalThis, "fetch")
    try {
      mount()
      expect(screen.getByText(/Rules are not saved or enforced/)).toBeInTheDocument()
      const add = screen.getByRole("button", { name: "Add preview rule" })
      await user.type(screen.getByLabelText("Model ID or pattern"), "gpt-x")
      expect(add).toBeDisabled() // exact rule requires a provider
      await user.selectOptions(screen.getByLabelText("Provider"), "openai")
      await user.click(add)
      await user.selectOptions(screen.getByLabelText("Provider"), "")
      await user.selectOptions(screen.getByLabelText("Match type"), "glob")
      await user.selectOptions(screen.getByLabelText("Preview action"), "enable")
      await user.type(screen.getByLabelText("Model ID or pattern"), "*")
      await user.click(add)
      await user.click(screen.getByRole("button", { name: "Calculate preview" }))
      expect(result("gpt-x").getByText("Would be disabled")).toBeInTheDocument()
      expect(result("fake/echo").getByText("Would be enabled")).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: /Remove rule: gpt-x/ }))
      expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
      await user.click(screen.getByRole("button", { name: "Calculate preview" }))
      expect(result("gpt-x").getByText("Would be enabled")).toBeInTheDocument()
      expect(fetch).not.toHaveBeenCalled()
    } finally { fetch.mockRestore() }
  })
  it("does not show stale results after the visible catalogue changes", async () => {
    const user = userEvent.setup()
    const { rerender } = mount()
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(screen.getAllByTestId("model-rule-result")).toHaveLength(3)
    rerender(<I18nProvider initialLocale="en"><ModelAvailabilityPreview models={[MODELS[0]!]} /></I18nProvider>)
    expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(screen.getAllByTestId("model-rule-result")).toHaveLength(1)
  })
  it("refuses oversized catalogue previews instead of partially applying rules", async () => {
    const user = userEvent.setup()
    mount(Array.from({ length: 1_001 }, (_, i) => ({ ...MODELS[0]!, id: `m-${i}` })))
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(screen.getByRole("alert")).toHaveTextContent("The preview exceeds its limits")
    expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
  })
})
