import { act, cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { SessionCapabilityView } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { NamedCapabilityPresets } from "../src/chat/NamedCapabilityPresets"
import { setStorageScope } from "../src/storage/scope"

const transport = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock("../src/api/transport", async original => ({ ...await original<typeof import("../src/api/transport")>(), request: transport.request }))
const view: SessionCapabilityView = {
  version: 1, supported: true, mode: "native", revision: 1, activationIsIntent: true,
  catalog: [{ metadata: { id: "skill:release", name: "Release", description: "", exposure: "onDemand", revision: 1 }, active: true, advertised: false, override: "activate" }],
}
const revision = "00000000-0000-4000-8000-000000000001"
const preset = { version: 1, activate: ["skill:release"], suppress: [] }
const loaded = { revision, presets: [{ name: "Release", preset, unavailable: 0 }] }
const component = (account = "first", v: SessionCapabilityView = view) => <I18nProvider initialLocale="en"><NamedCapabilityPresets key={account} account={account} view={v} disabled={false} /></I18nProvider>
afterEach(() => { cleanup(); transport.request.mockReset(); setStorageScope(null) })

it("inspects and explicitly saves/removes named metadata, filtering preview by current catalogue", async () => {
  setStorageScope("first")
  transport.request.mockResolvedValueOnce({ revision: null, presets: [] }).mockResolvedValueOnce({ revision }).mockResolvedValueOnce(loaded)
  const user = userEvent.setup()
  const { rerender } = render(component())
  expect(transport.request).not.toHaveBeenCalled()
  await user.click(screen.getByRole("button", { name: "Inspect named presets" }))
  await user.type(await screen.findByRole("textbox", { name: "Preset name" }), "Release")
  await user.click(screen.getByRole("button", { name: "Save or replace named preset with current choices" }))
  expect(JSON.parse(transport.request.mock.calls[1]![1]!.body)).toEqual({ expectedRevision: null, name: "Release", preset })
  const group = await screen.findByRole("group", { name: "Release" })
  expect(within(group).getByRole("textbox")).toHaveValue(JSON.stringify(preset, null, 2))
  rerender(component("first", { ...view, catalog: [] }))
  expect(within(group).getByRole("textbox")).toHaveValue(JSON.stringify({version: 1, activate: [], suppress: []}, null, 2))
  expect(screen.getByText("Unavailable saved choices: 1")).toBeVisible()
  transport.request.mockResolvedValueOnce({ revision }).mockResolvedValueOnce({revision,presets:[]})
  await user.click(within(group).getByRole("button", { name: "Remove named preset" }))
  expect(JSON.parse(transport.request.mock.calls[3]![1]!.body)).toEqual({ expectedRevision: revision, name: "Release", preset: null })
  expect(screen.queryByRole("group", { name: "Release" })).toBeNull()
  setStorageScope("second")
  rerender(component("second"))
  expect(screen.queryByRole("textbox", {name:"Preset name"})).toBeNull()
})


it("ignores late named snapshot data after switching account scope", async () => {
  setStorageScope("first")
  let finish!: (value: unknown) => void
  transport.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const user = userEvent.setup()
  const { rerender } = render(component())
  await user.click(screen.getByRole("button", { name: "Inspect named presets" }))
  setStorageScope("second")
  await act(async () => finish(loaded))
  expect(screen.queryByRole("group", { name: "Release" })).toBeNull()
  rerender(component("second"))
  expect(screen.queryByRole("group", { name: "Release" })).toBeNull()
})
