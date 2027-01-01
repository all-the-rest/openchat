import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { EventEnvelope, SessionCapabilityView } from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { SessionCapabilityPicker } from "../src/chat/SessionCapabilityPicker"
import { readCapabilityView } from "../src/chat/sessionCapabilities"
import { ApiError } from "../src/api/transport"

const mocks = vi.hoisted(() => ({ request: vi.fn(), listeners: new Set<(event: EventEnvelope) => void>() }))
vi.mock("../src/api/transport", async original => ({ ...await original<typeof import("../src/api/transport")>(), request: mocks.request }))
vi.mock("../src/api/events", () => ({ useEventStreamOrNull: () => ({ reconnect: 0, subscribe }) }))
function subscribe(listener: (event: EventEnvelope) => void) {
  mocks.listeners.add(listener)
  return () => { mocks.listeners.delete(listener) }
}
function snapshot(revision = 1, activated = false): SessionCapabilityView {
  return { version: 1, activationIsIntent: true, mode: "native", supported: true, revision,
    catalog: [
      { metadata: { id: "skill:release", name: "Release", description: "Prepare a release", exposure: "onDemand", revision: 1 }, active: activated, advertised: false, override: activated ? "activate" : "inherit" },
      { metadata: { id: "mcp:operator:tracker", name: "Tracker", description: "Review tasks", exposure: "advertised", revision: 1 }, active: false, advertised: true, override: "inherit" },
    ] }
}
const path = "/api/sessions/alpha/capabilities"
const wrap = (id = "alpha", disabled = false) => <I18nProvider initialLocale="en"><SessionCapabilityPicker key={id} sessionID={id} disabled={disabled} /></I18nProvider>
async function open() {
  const user = userEvent.setup()
  await user.click(screen.getByTestId("session-capabilities-trigger"))
  return user
}
const activate = () => screen.getByRole("button", { name: "Activate Release" })
const emit = (sessionID: string) => act(() => { for (const listener of mocks.listeners) listener({ type: EVENT.sessionUpdated, id: "event", created: 1, data: { sessionID, fields: ["capabilities"] } }) })

beforeEach(() => { mocks.request.mockReset(); mocks.listeners.clear() })
describe("existing-session capability preferences", () => {
  it("loads only on demand, follows keyboard search and sends a precise observed edit", async () => {
    let state = snapshot()
    mocks.request.mockImplementation(async (route, init) => {
      expect(route).toBe(path)
      if (init?.method === "PATCH") {
        expect(JSON.parse(init.body)).toEqual({ version: 1, expectedRevision: 1, activate: ["skill:release"], suppress: [] })
        state = snapshot(2, true)
        return { version: 1, revision: 2 }
      }
      return state
    })
    render(wrap())
    expect(mocks.request).not.toHaveBeenCalled()
    const user = await open()
    await screen.findByText("Tracker")
    const search = screen.getByRole("searchbox", { name: "Search capabilities" })
    expect(search).toHaveFocus()
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "skill")
    expect(screen.queryByText("Tracker")).toBeNull()
    await user.type(search, "prepare")
    expect(screen.getByText("Release")).toBeVisible()
    await user.click(activate())
    await screen.findByText("Selected to load")
    expect(search).toHaveFocus()
    expect(activate()).toHaveAttribute("aria-disabled", "true")
    expect(mocks.request.mock.calls.map(([url, init]) => [url, init?.method ?? "GET"])).toEqual([[path, "GET"], [path, "PATCH"], [path, "GET"]])
  })

  it("refreshes the authoritative state on conflict and never retries a write", async () => {
    let state = snapshot()
    mocks.request.mockImplementation(async (_route, init) => {
      if (init?.method === "PATCH") { state = snapshot(2, true); throw new ApiError(409, "conflict") }
      return state
    })
    render(wrap())
    const user = await open()
    await screen.findByText("Release")
    await user.click(activate())
    await screen.findByRole("alert")
    await screen.findByText("Selected to load")
    expect(mocks.request.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1)
    emit("different-session")
    expect(mocks.request).toHaveBeenCalledTimes(3)
    state = { ...snapshot(3, true), catalog: [] }
    emit("alpha")
    await screen.findByText("No matching capabilities.")
    expect(screen.queryByText("Release")).toBeNull()
  })

  it("keeps the newest scoped event refresh when an earlier read settles late", async () => {
    let resolve!: (value: SessionCapabilityView) => void
    mocks.request.mockImplementationOnce(() => new Promise<SessionCapabilityView>(done => { resolve = done }))
      .mockResolvedValueOnce(snapshot(2, true))
    render(wrap())
    await open()
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    emit("alpha")
    await screen.findByText("Selected to load")
    await act(async () => { resolve(snapshot()) })
    expect(screen.getByText("Selected to load")).toBeVisible()
    expect(activate()).toHaveAttribute("aria-disabled", "true")
  })

  it("accepts the public catalogue size and UTF-16 metadata limits", () => {
    const template = snapshot().catalog[0]!
    const catalog = Array.from({ length: 513 }, (_, i) => ({ ...template, metadata: { ...template.metadata,
      id: `skill:item-${i}`, name: i === 0 ? "" : "界".repeat(128) } }))
    expect(readCapabilityView({ ...snapshot(), catalog }).catalog).toHaveLength(513)
  })

  it("does not render a stale read after switching or closing the picker", async () => {
    let resolve!: (value: SessionCapabilityView) => void
    mocks.request.mockImplementationOnce(() => new Promise<SessionCapabilityView>(done => { resolve = done }))
      .mockResolvedValueOnce({ ...snapshot(), catalog: [] })
    const { rerender } = render(wrap())
    await open()
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    rerender(wrap("beta"))
    await open()
    await screen.findByText("No matching capabilities.")
    await act(async () => { resolve(snapshot()) })
    expect(screen.queryByText("Release")).toBeNull()
    expect(mocks.request.mock.calls.map(([url]) => url)).toEqual([path, "/api/sessions/beta/capabilities"])
  })

  it("shows unsupported and running state without allowing selection writes", async () => {
    mocks.request.mockResolvedValueOnce({ ...snapshot(), supported: false })
    const { rerender } = render(wrap())
    const user = await open()
    await screen.findByText("Session capability selection is unavailable on this host.")
    expect(activate()).toHaveAttribute("aria-disabled", "true")
    await user.click(activate())
    expect(mocks.request).toHaveBeenCalledTimes(1)
    mocks.request.mockResolvedValueOnce(snapshot())
    await user.click(screen.getByRole("button", { name: "Refresh selection" }))
    await waitFor(() => expect(activate()).toHaveAttribute("aria-disabled", "false"))
    rerender(wrap("alpha", true))
    await user.click(activate())
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })
})
