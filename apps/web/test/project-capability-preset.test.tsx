import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SessionCapabilityView } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { ProjectCapabilityPreset, readProjectPreset, snapshotProjectPreset } from "../src/chat/ProjectCapabilityPreset"
import { SessionCapabilityPicker } from "../src/chat/SessionCapabilityPicker"
import { setStorageScope } from "../src/storage/scope"

const identity = vi.hoisted(() => ({ user: "first", status: "authenticated" }))
const transport = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock("../src/api/transport", async original => ({ ...await original<typeof import("../src/api/transport")>(), request: transport.request }))
vi.mock("../src/api/events", () => ({ useEventStreamOrNull: () => null }))
vi.mock("../src/auth/provider", () => ({ useAuthOrNull: () => identity }))
const view: SessionCapabilityView = {
  version: 1, supported: true, mode: "native", revision: 1, activationIsIntent: true,
  catalog: [
    { metadata: { id: "skill:release", name: "Release", description: "", exposure: "onDemand", revision: 1 }, active: true, advertised: false, override: "activate" },
    { metadata: { id: "mcp:operator:tracker", name: "Tracker", description: "", exposure: "advertised", revision: 1 }, active: false, advertised: false, override: "suppress" },
    { metadata: { id: "skill:implicit", name: "Implicit", description: "", exposure: "active", revision: 1 }, active: true, advertised: false, override: "inherit" },
  ],
}
const component = (current = view) => <I18nProvider initialLocale="en"><ProjectCapabilityPreset disabled={false} view={current} /></I18nProvider>
afterEach(() => { transport.request.mockReset(); cleanup(); localStorage.clear(); identity.user = "first"; identity.status = "authenticated"; setStorageScope(null) })

describe("local project presets", () => {
  it("only snapshots explicit choices; rejects malformed or unsupported metadata", () => {
    expect(snapshotProjectPreset(view)).toEqual({ version: 1, activate: ["skill:release"], suppress: ["mcp:operator:tracker"] })
    expect(snapshotProjectPreset({ ...view, mode: "legacy" })).toBeNull()
    expect(readProjectPreset('{"version":1,"activate":["wrong"]}')).toBeNull()
    expect(readProjectPreset('{"version":1,"activate":["skill:release"],"suppress":["skill:release"]}')).toBeNull()
  })
  it("saves, reloads and removes only the scoped browser preference", async () => {
    setStorageScope("first")
    const user = userEvent.setup()
    const first = render(component())
    await user.click(screen.getByRole("button", { name: "Save current choices as preset" }))
    expect(screen.getByText("Saved choices: 2")).toBeVisible()
    first.unmount()
    const second = render(component({ ...view, catalog: [] }))
    expect(screen.getByText("Saved choices: 2")).toBeVisible()
    expect(screen.queryByText("Release: Activate")).toBeNull()
    expect(screen.getByRole("textbox", { name: "Copyable selection preview (available choices only)" })).toHaveValue(JSON.stringify({version: 1, activate: [], suppress: []}, null, 2))
    second.unmount()
    identity.user = "other"
    setStorageScope("other")
    const other = render(component())
    expect(screen.queryByText("Saved choices: 2")).toBeNull()
    other.unmount()
    identity.user = "first"
    setStorageScope("first")
    render(component({ ...view, catalog: view.catalog.map(row => ({ ...row, override: "inherit" })) }))
    expect(screen.getByText("Release: Activate")).toBeVisible()
    expect(screen.getByText("Available saved choices differing from this chat: 2")).toBeVisible()
    expect(screen.getByRole("textbox", { name: "Copyable selection preview (available choices only)" })).toHaveValue(JSON.stringify({version: 1, activate: ["skill:release"], suppress: ["mcp:operator:tracker"]}, null, 2))
    await user.click(screen.getByRole("button", { name: "Remove local preset" }))
    expect(screen.queryByText("Saved choices: 2")).toBeNull()
    expect(screen.getByText("Local project preset")).toHaveFocus()
  })
  it("does not offer stale choices during a real picker refresh and omits revoked IDs afterwards", async () => {
    setStorageScope("first")
    let finishRefresh!: (value: SessionCapabilityView) => void
    transport.request.mockResolvedValueOnce(view).mockImplementationOnce(() => new Promise<SessionCapabilityView>(resolve => { finishRefresh = resolve }))
    const user = userEvent.setup()
    render(<I18nProvider initialLocale="en"><SessionCapabilityPicker sessionID="alpha" disabled={false} /></I18nProvider>)
    await user.click(screen.getByTestId("session-capabilities-trigger"))
    const save = await screen.findByRole("button", { name: "Save current choices as preset" })
    await user.click(save)
    const previewLabel = "Copyable selection preview (available choices only)"
    expect(screen.getByRole("textbox", { name: previewLabel })).toHaveValue(JSON.stringify({version: 1, activate: ["skill:release"], suppress: ["mcp:operator:tracker"]}, null, 2))
    await user.click(screen.getByRole("button", { name: "Refresh selection" }))
    expect(save).toBeDisabled()
    expect(screen.queryByRole("textbox", { name: previewLabel })).toBeNull()
    expect(screen.queryByText("Release: Activate")).toBeNull()
    expect(screen.queryByText("Available saved choices differing from this chat: 0")).toBeNull()
    await act(async () => finishRefresh({ ...view, revision: 2, catalog: view.catalog.filter(row => row.metadata.id !== "skill:release") }))
    expect(screen.getByRole("textbox", { name: previewLabel })).toHaveValue(JSON.stringify({version: 1, activate: [], suppress: ["mcp:operator:tracker"]}, null, 2))
    expect(screen.queryByText("Release: Activate")).toBeNull()
    expect(save).toBeEnabled()
  })
  it("recalls only current permitted metadata into the scoped local preference", async () => {
    setStorageScope("first")
    transport.request.mockResolvedValueOnce({
      revision: "00000000-0000-4000-8000-000000000001",
      presets: [{ name: "Project A", preset: { version: 1, activate: ["skill:release", "skill:revoked"], suppress: [] }, unavailable: 0 }],
    })
    const user = userEvent.setup()
    const { rerender } = render(component())
    await user.click(screen.getByRole("button", { name: "Inspect named presets" }))
    const recall = await screen.findByRole("button", { name: "Replace local preset with available choices" })
    await user.click(recall)
    expect(localStorage.getItem("openchat.user:first:openchat.project-capability-preset.v1")).toBe(JSON.stringify({version: 1, activate: ["skill:release"], suppress: []}))
    expect(screen.getByText("Saved choices: 1")).toBeVisible()
    expect(screen.getByText("Local preset replaced. Chat choices are unchanged.")).toBeVisible()
    expect(transport.request).toHaveBeenCalledTimes(1)
    setStorageScope("other")
    await user.click(recall)
    expect(localStorage.getItem("openchat.user:other:openchat.project-capability-preset.v1")).toBeNull()
    identity.user = "other"
    rerender(component())
    expect(screen.queryByText("Saved choices: 1")).toBeNull()
  })
  it("does not render a writer before identity scope is established", () => {
    setStorageScope("other")
    render(component())
    expect(screen.queryByRole("button", { name: "Save current choices as preset" })).toBeNull()
    expect(localStorage.length).toBe(0)
  })
})
