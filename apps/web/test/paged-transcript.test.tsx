import type { Message } from "@openchat/contracts"
import { messageText } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { usePagedTranscript } from "../src/chat/usePagedTranscript"
import type { MessagePage } from "../src/chat/message-pages"

const mocks = vi.hoisted(() => ({ page: vi.fn(), inbox: vi.fn(), versions: vi.fn() }))
vi.mock("../src/chat/message-pages", async importOriginal => ({
  ...await importOriginal<typeof import("../src/chat/message-pages")>(), listMessagePage: mocks.page,
}))
vi.mock("../src/api/client", () => ({ api: { listInbox: mocks.inbox } }))
vi.mock("../src/api/documents", () => ({ documents: { listVersions: mocks.versions } }))

const row = (sessionID: string, id: string): Message => ({
  id, sessionID, role: "assistant", parts: [{ type: "text", id: `part-${id}`, text: id }], created: 1, status: "complete",
})
const page = (sessionID: string, ids: string[], nextBefore: string | null): MessagePage => ({
  messages: ids.map(id => row(sessionID, id)), nextBefore,
})
function deferred<T>() {
  let resolve!: (value: T) => void
  const result = new Promise<T>(done => { resolve = done })
  return { result, resolve }
}

function Probe({ sessionID }: { sessionID: string }) {
  const chat = usePagedTranscript(sessionID, { loaded: () => undefined, failed: () => undefined })
  return <>
    <output data-testid="messages">{chat.messages.map(messageText).join("|")}</output>
    <output data-testid="cursor">{chat.nextBefore ?? "end"}</output>
    <button disabled={!chat.nextBefore || chat.olderLoading} onClick={() => void chat.loadOlder()}>older</button>
    <button onClick={() => void chat.reload({ silent: true })}>reconnect</button>
    <button onClick={() => chat.setMessages(current => [...current, row(sessionID, "live")])}>live update</button>
  </>
}

beforeEach(() => {
  mocks.page.mockReset()
  mocks.inbox.mockResolvedValue([])
  mocks.versions.mockResolvedValue([])
})

describe("paged transcript hook", () => {
  it("coalesces a reconnect during an older read, retaining chronological prefix and live additions", async () => {
    const earlier = deferred<MessagePage>()
    mocks.page.mockResolvedValueOnce(page("s", ["c", "d"], "older"))
      .mockReturnValueOnce(earlier.result)
      .mockResolvedValueOnce(page("s", ["c", "d", "server-live"], "older"))
    render(<Probe sessionID="s" />)
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("c|d"))
    fireEvent.click(screen.getByRole("button", { name: "older" }))
    fireEvent.click(screen.getByText("reconnect"))
    fireEvent.click(screen.getByText("live update"))
    expect(mocks.page).toHaveBeenCalledTimes(2)
    // The local event was present before the subsequent snapshot, so the
    // authoritative fresh page, not a duplicate local row, wins after resync.
    await act(async () => earlier.resolve(page("s", ["a", "b"], null)))
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("a|b|c|d|server-live"))
    expect(mocks.page.mock.calls).toEqual([["s"], ["s", "older"], ["s"]])
    expect(screen.getByTestId("cursor")).toHaveTextContent("end")
  })
  it("ignores an older response after A/B/A navigation", async () => {
    const stale = deferred<MessagePage>()
    mocks.page.mockResolvedValueOnce(page("a", ["first-a"], "older"))
      .mockReturnValueOnce(stale.result)
      .mockResolvedValueOnce(page("b", ["only-b"], null))
      .mockResolvedValueOnce(page("a", ["new-a"], null))
    const { rerender } = render(<Probe sessionID="a" />)
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("first-a"))
    fireEvent.click(screen.getByRole("button", { name: "older" }))
    rerender(<Probe sessionID="b" />)
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("only-b"))
    rerender(<Probe sessionID="a" />)
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("new-a"))
    await act(async () => stale.resolve(page("a", ["old-a"], null)))
    expect(screen.getByTestId("messages")).toHaveTextContent("new-a")
    expect(screen.getByTestId("messages")).not.toHaveTextContent("old-a")
  })
  it("an empty display page with an opaque cursor can continue to earlier messages", async () => {
    mocks.page.mockResolvedValueOnce(page("s", [], "older"))
      .mockResolvedValueOnce(page("s", ["old"], null))
    render(<Probe sessionID="s" />)
    await waitFor(() => expect(screen.getByRole("button", { name: "older" })).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: "older" }))
    await waitFor(() => expect(screen.getByTestId("messages")).toHaveTextContent("old"))
    expect(screen.getByTestId("cursor")).toHaveTextContent("end")
  })
})
