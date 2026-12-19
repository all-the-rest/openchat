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

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listMessages.mockResolvedValue([])
  mocks.listInbox.mockResolvedValue([])
  mocks.prompt.mockResolvedValue({ ok: true, messageID: "msg_b" })
})

describe("in-flight transcript load", () => {
  it("keeps a message sent while the initial load is in flight", async () => {
    let resolveLoad!: (messages: Message[]) => void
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
})
