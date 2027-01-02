import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { AdminDefaultModelSettings } from "../src/settings/AdminDefaultModelSettings"
import { MODELS } from "./model-fixtures"

const api = vi.hoisted(() => ({ adminDefaultModel: vi.fn(), setAdminDefaultModel: vi.fn() }))
vi.mock("../src/api/client", () => ({ api }))

function mount(onSaved = vi.fn()) {
  render(<I18nProvider initialLocale="en"><AdminDefaultModelSettings models={MODELS} onSaved={onSaved} /></I18nProvider>)
  return onSaved
}

beforeEach(() => {
  api.adminDefaultModel.mockReset().mockResolvedValue({ modelId: MODELS[0]!.id })
  api.setAdminDefaultModel.mockReset().mockImplementation(async (modelId: string) => ({ modelId }))
})

describe("installation default editor", () => {
  it("saves an explicit model selection and refreshes the parent only after confirmation", async () => {
    const user = userEvent.setup()
    const onSaved = mount()
    const picker = screen.getByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[0]!.id))
    const save = screen.getByRole("button", { name: "Save installation default" })
    expect(save).toBeDisabled()
    await user.selectOptions(picker, MODELS[1]!.id)
    await user.click(save)
    expect(await screen.findByText("Installation default saved.")).toBeInTheDocument()
    expect(api.setAdminDefaultModel).toHaveBeenCalledWith(MODELS[1]!.id)
    expect(onSaved).toHaveBeenCalledOnce()
  })
  it("reports a failed write without claiming the default was changed", async () => {
    api.setAdminDefaultModel.mockRejectedValueOnce(new Error("unavailable"))
    const user = userEvent.setup()
    const onSaved = mount()
    const picker = screen.getByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[0]!.id))
    await user.selectOptions(picker, MODELS[1]!.id)
    await user.click(screen.getByRole("button", { name: "Save installation default" }))
    expect(await screen.findByText("The installation default could not be changed.")).toBeInTheDocument()
    expect(onSaved).not.toHaveBeenCalled()
  })
  it("does not show an editor if the host lacks the management endpoint", async () => {
    api.adminDefaultModel.mockRejectedValueOnce(new Error("unavailable"))
    mount()
    expect(await screen.findByText("The backend does not currently offer installation default management.")).toBeInTheDocument()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(api.setAdminDefaultModel).not.toHaveBeenCalled()
  })
  it("does not offer or save an ID shared by multiple providers", async () => {
    const user = userEvent.setup()
    const onSaved = vi.fn()
    const view = (models = MODELS) => <I18nProvider initialLocale="en">
      <AdminDefaultModelSettings models={models} onSaved={onSaved} />
    </I18nProvider>
    const { rerender } = render(view())
    const picker = screen.getByRole("combobox")
    await waitFor(() => expect(picker).toHaveValue(MODELS[0]!.id))
    await user.selectOptions(picker, MODELS[1]!.id)
    const save = screen.getByRole("button", { name: "Save installation default" })
    expect(save).toBeEnabled()
    rerender(view([...MODELS, { ...MODELS[1]!, providerID: "duplicate-provider" }]))
    expect(screen.getByText("Some model IDs are ambiguous and cannot be selected.")).toBeVisible()
    expect(screen.queryByRole("option", { name: /Fake Echo/ })).toBeNull()
    expect(save).toBeDisabled()
    expect(api.setAdminDefaultModel).not.toHaveBeenCalled()
  })

})
