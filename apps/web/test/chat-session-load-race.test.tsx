import type { Message } from "@openchat/contracts"
import { messageText } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { EventStreamProvider } from "../src/api/events"
import { useChatSession } from "../src/chat/useChatSession"

const mocks = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listInbox: vi.fn(),
  prompt: vi.fn(),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {},
}))

function Probe() {
  const chat = useChatSession("ses_1")
  return (
    <div>
      {chat.messages.map((message) => (
        <p key={message.id}>{messageText(message)}</p>
      ))}
      <button type="button" onClick={() => void chat.send("sent during load")}>
        send
      </button>
    </div>
  )
}

/** Same hook, but the session can be switched between renders. */
function SwitchProbe({ id }: { id: string }) {
  const chat = useChatSession(id)
  return <p data-testid="texts">{chat.messages.map((message) => messageText(message)).join("|")}</p>
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listMessages.mockResolvedValue([])
  mocks.listInbox.mockResolvedValue([])
  mocks.prompt.mockResolvedValue({ ok: true, messageID: "msg_b" })
})

describe("in-flight transcript load", () => {
  it("keeps a message sent while the initial load is in flight", async () => {    let resolveLoad!: (messages: Message[]) => void
    mocks.listMessages.mockReturnValueOnce(
      new Promise<Message[]>((resolve) => {
        resolveLoad = resolve
      }),
    )

    render(
      <EventStreamProvider>
        <Probe />
      </EventStreamProvider>,
    )

    fireEvent.click(screen.getByText("send"))
    await waitFor(() => expect(mocks.prompt).toHaveBeenCalled())

    const loaded: Message = {
      id: "msg_loaded",
      sessionID: "ses_1",
      role: "assistant",
      parts: [{ type: "text", id: "part_loaded", text: "loaded answer" }],
      created: 1,
      status: "complete",
    }
    await act(async () => {
      resolveLoad([loaded])
    })

    // The snapshot is applied and the optimistic message survives it: a load
    // that never applies its result would fail the first assertion, and
    // replacing the list would fail the second (#145).
    expect(await screen.findByText("loaded answer")).toBeInTheDocument()
    expect(screen.getByText("sent during load")).toBeInTheDocument()
  })

  it("does not apply a stale load after an A → B → A switch", async () => {
    // A's first load is still in flight when the user returns to A: its late
    // response must not overwrite the newer load, and its finally must not
    // clear the newer load's guard (#154 M3).
    const loads: Array<(messages: Message[]) => void> = []
    mocks.listMessages.mockImplementation(
      () =>
        new Promise<Message[]>((resolve) => {
          loads.push(resolve)
        }),
    )
    const answer = (text: string): Message => ({
      id: "msg_a",
      sessionID: "ses_a",
      role: "assistant",
      parts: [{ type: "text", id: "part_a", text }],
      created: 1,
      status: "complete",
    })
    const { rerender } = render(
      <EventStreamProvider>
        <SwitchProbe id="ses_a" />
      </EventStreamProvider>,
    )
    await waitFor(() => expect(loads).toHaveLength(1))
    rerender(
      <EventStreamProvider>
        <SwitchProbe id="ses_b" />
      </EventStreamProvider>,
    )
    await waitFor(() => expect(loads).toHaveLength(2))
    rerender(
      <EventStreamProvider>
        <SwitchProbe id="ses_a" />
      </EventStreamProvider>,
    )
    await waitFor(() => expect(loads).toHaveLength(3))

    // The stale A1 answer resolves first, the current A2 one after it. Without
    // the generation guard A1 applies, and A2's merge then prefers the "stale"
    // local copy over its own snapshot - the user is left with outdated text.
    await act(async () => loads[0]!([answer("stale")]))
    await act(async () => loads[2]!([answer("fresh")]))
    expect(screen.getByTestId("texts")).toHaveTextContent("fresh")
  })
})
