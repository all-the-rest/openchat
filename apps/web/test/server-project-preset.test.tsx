import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SessionCapabilityView } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { ServerProjectPreset } from "../src/chat/ServerProjectPreset"
import { setStorageScope } from "../src/storage/scope"
import { ApiError } from "../src/api/transport"

const transport = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock("../src/api/transport", async original => ({ ...await original<typeof import("../src/api/transport")>(), request: transport.request }))
const view: SessionCapabilityView = {
  version: 1, supported: true, mode: "native", revision: 1, activationIsIntent: true,
  catalog: [{ metadata: { id: "skill:release", name: "Release", description: "", exposure: "onDemand", revision: 1 }, active: true, advertised: false, override: "activate" }],
}
const revision = "00000000-0000-4000-8000-000000000001"
const nextRevision = "00000000-0000-4000-8000-000000000002"
const component = (account = "first", current: SessionCapabilityView | null = view) => <I18nProvider initialLocale="en"><ServerProjectPreset key={account} account={account} view={current} disabled={!current} /></I18nProvider>
const saved = { revision, preset: { version: 1, activate: ["skill:release"], suppress: [] }, unavailable: 0 }
const preview = "Copyable selection preview (available choices only)"
afterEach(() => { cleanup(); transport.request.mockReset(); setStorageScope(null) })

describe("explicit server preset UI", () => {
  it("inspects first, saves revisioned choices only, and refreshes preview on catalogue loss", async () => {
    setStorageScope("first")
    transport.request.mockResolvedValueOnce({ revision: null, preset: null, unavailable: 0 }).mockResolvedValueOnce(saved)
    const user = userEvent.setup()
    const { rerender } = render(component())
    expect(transport.request).not.toHaveBeenCalled()
    await user.click(screen.getByRole("button", { name: "Inspect server preset" }))
    await user.click(await screen.findByRole("button", { name: "Save current choices across devices" }))
    expect(JSON.parse(transport.request.mock.calls[1]![1]!.body)).toEqual({ expectedRevision: null, preset: saved.preset })
    expect(await screen.findByRole("textbox", { name: preview })).toHaveValue(JSON.stringify(saved.preset, null, 2))
    expect(screen.getByText("Server-saved project preset")).toHaveFocus()
    rerender(component("first", null))
    expect(screen.queryByRole("textbox", { name: preview })).toBeNull()
    rerender(component("first", { ...view, catalog: [] }))
    expect(screen.getByRole("textbox", { name: preview })).toHaveValue(JSON.stringify({version: 1, activate: [], suppress: []}, null, 2))
    expect(screen.getByText("Unavailable saved choices: 1")).toBeVisible()
    transport.request.mockResolvedValueOnce({ revision: nextRevision, preset: null, unavailable: 0 })
    await user.click(screen.getByRole("button", { name: "Remove server preset" }))
    expect(JSON.parse(transport.request.mock.calls[2]![1]!.body)).toEqual({ expectedRevision: revision, preset: null })
    expect(screen.queryByRole("textbox", { name: preview })).toBeNull()
    expect(screen.getByText("Server-saved project preset")).toHaveFocus()
    setStorageScope("second")
    rerender(component("second"))
    expect(screen.queryByRole("button", { name: "Save current choices across devices" })).toBeNull()
  })
  it("reports CAS failure without replay and requires another inspection", async () => {
    setStorageScope("first")
    transport.request.mockResolvedValueOnce({ revision: null, preset: null, unavailable: 0 })
      .mockRejectedValueOnce(new ApiError(409, "conflict"))
    const user = userEvent.setup()
    render(component())
    await user.click(screen.getByRole("button", { name: "Inspect server preset" }))
    await user.click(await screen.findByRole("button", { name: "Save current choices across devices" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Preset changed elsewhere")
    expect(transport.request).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("button", { name: "Save current choices across devices" })).toBeNull()
  })
  it.each([false, true])("ignores delayed response after scope changes without component unmount (error: %s)", async fails => {
    setStorageScope("first")
    let finish!: () => void
    transport.request.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => fails ? reject(new ApiError(409, "conflict")) : resolve(saved)
    }))
    const user = userEvent.setup()
    const { rerender } = render(component())
    await user.click(screen.getByRole("button", { name: "Inspect server preset" }))
    setStorageScope("second")
    await act(async () => finish())
    expect(screen.queryByRole("textbox", { name: preview })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "Save current choices across devices" })).toBeNull()
    rerender(component("second"))
    expect(screen.queryByRole("textbox", { name: preview })).toBeNull()
  })
})
