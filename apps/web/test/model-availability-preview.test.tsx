import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { ModelAvailabilityPreview } from "../src/settings/ModelAvailabilityPreview"
import { MODELS } from "./model-fixtures"
import { api, ApiError } from "../src/api/client"
import { previewModelAvailability, type ModelAvailabilityPreviewResponse, type ModelAvailabilityPolicy } from "@openchat/contracts"

afterEach(() => vi.restoreAllMocks())
function fakePreview(models = MODELS) {
  return async (policy: ModelAvailabilityPolicy) => {
    const decisions = previewModelAvailability(policy, models.map((model) => ({ providerID: model.providerID, modelID: model.id, configuredAndPermitted: true })))
    if (!decisions) throw new ApiError(422, "fixture limit", "preview_limit")
    return { rows: models.map((model, index) => ({ providerID: model.providerID, modelID: model.id, enabled: decisions[index]!.enabled })) }
  }
}

function mount(models = MODELS) {
  return render(<I18nProvider initialLocale="en"><ModelAvailabilityPreview models={models} /></I18nProvider>)
}
function result(id: string) {
  const row = screen.getAllByTestId("model-rule-result").find((element) => element.textContent?.includes(id))
  expect(row).toBeDefined()
  return within(row!)
}

describe("server-backed model availability sandbox", () => {
  it("previews provider-qualified exact and broad rules without applying them", async () => {
    const user = userEvent.setup()
    const preview = vi.spyOn(api, "previewModelAvailability").mockImplementation(fakePreview())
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
      await screen.findAllByTestId("model-rule-result")
      expect(result("gpt-x").getByText("Would be disabled")).toBeInTheDocument()
      expect(result("fake/echo").getByText("Would be enabled")).toBeInTheDocument()
      await user.click(screen.getByRole("button", { name: /Remove rule: gpt-x/ }))
      expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
      await user.click(screen.getByRole("button", { name: "Calculate preview" }))
      await screen.findAllByTestId("model-rule-result")
      expect(result("gpt-x").getByText("Would be enabled")).toBeInTheDocument()
      expect(preview).toHaveBeenCalledTimes(2)
      expect(preview.mock.calls[0]?.[0]).toMatchObject({ defaultEnabled: true, rules: [{ providerID: "openai" }, { providerID: null }] })
    } finally { preview.mockRestore() }
  })
  it("does not show stale results after the visible catalogue changes", async () => {
    const user = userEvent.setup()
    const preview = vi.spyOn(api, "previewModelAvailability").mockImplementation(fakePreview())
    const { rerender } = mount()
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(await screen.findAllByTestId("model-rule-result")).toHaveLength(3)
    rerender(<I18nProvider initialLocale="en"><ModelAvailabilityPreview models={[MODELS[0]!]} /></I18nProvider>)
    expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
    preview.mockImplementation(fakePreview([MODELS[0]!]))
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(await screen.findAllByTestId("model-rule-result")).toHaveLength(1)
  })
  it("refuses oversized catalogue previews instead of partially applying rules", async () => {
    const user = userEvent.setup()
    const models = Array.from({ length: 1_001 }, (_, i) => ({ ...MODELS[0]!, id: `m-${i}` }))
    vi.spyOn(api, "previewModelAvailability").mockImplementation(fakePreview(models))
    mount(models)
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("The preview exceeds its limits")
    expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
  })

  it("rejects stale catalogue identities and late answers after rule changes", async () => {
    const user = userEvent.setup()
    const preview = vi.spyOn(api, "previewModelAvailability").mockImplementation(fakePreview([MODELS[0]!]))
    mount()
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("The catalogue changed")
    let resolve!: (value: ModelAvailabilityPreviewResponse) => void
    preview.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    await user.click(screen.getByLabelText("Enable unmatched models in preview"))
    await act(async () => resolve(await fakePreview()({ defaultEnabled: true, rules: [] })))
    expect(screen.queryAllByTestId("model-rule-result")).toHaveLength(0)
    preview.mockImplementation(fakePreview([...MODELS].reverse()))
    await user.click(screen.getByRole("button", { name: "Calculate preview" }))
    await screen.findAllByTestId("model-rule-result")
    expect(result("gpt-x").getByText("Would be disabled")).toBeInTheDocument()
  })
})
