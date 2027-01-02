import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ModelInfo } from "@openchat/contracts"
import { CompletionProvider, useCompletion } from "../src/chat/completion"
import { MODELS } from "./model-fixtures"

const mocks = vi.hoisted(() => ({ models: vi.fn(), agents: vi.fn(), providerStatus: vi.fn() }))
vi.mock("../src/api/client", () => ({ api: mocks }))
function Probe() {
  const { models, refreshModels, loaded } = useCompletion()
  return <>
    <output data-testid="catalogue">{models.map(row => row.id).join(",")}</output>
    <output data-testid="loaded">{String(loaded)}</output>
    <button onClick={() => void refreshModels().catch(() => undefined)}>Refresh catalogue</button>
  </>
}
afterEach(() => { vi.resetAllMocks(); localStorage.clear() })
describe("completion catalogue refresh", () => {
  it("retains the newest provider refresh when earlier mount and refresh responses settle late", async () => {
    const initial = Promise.withResolvers<ModelInfo[]>()
    const old = Promise.withResolvers<{ models: ModelInfo[] }>()
    const fresh = Promise.withResolvers<{ models: ModelInfo[] }>()
    mocks.models.mockReturnValue(initial.promise)
    mocks.agents.mockResolvedValue([])
    mocks.providerStatus.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
    render(<CompletionProvider><Probe /></CompletionProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Refresh catalogue" }))
    fireEvent.click(screen.getByRole("button", { name: "Refresh catalogue" }))
    await act(async () => fresh.resolve({ models: [MODELS[2]!] }))
    expect(screen.getByTestId("catalogue")).toHaveTextContent(MODELS[2]!.id)
    await act(async () => old.resolve({ models: [MODELS[1]!] }))
    await act(async () => initial.resolve([MODELS[0]!]))
    await waitFor(() => expect(screen.getByTestId("loaded")).toHaveTextContent("true"))
    expect(screen.getByTestId("catalogue").textContent).toBe(MODELS[2]!.id)
  })
})
