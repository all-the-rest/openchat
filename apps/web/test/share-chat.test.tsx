import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { SharedChat, ShareLink, ShareLinkStatus } from "@openchat/contracts"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { ShareChatButton } from "../src/chat/ShareChatButton"
import { I18nProvider } from "../src/i18n/provider"
import { SharedChatPage } from "../src/pages/SharedChatPage"

const CHAT: SharedChat = {
  title: "Planning notes",
  createdAt: 1_700_000_000_000,
  expiresAt: 1_800_000_000_000,
  messages: [
    { id: "m1", role: "user", text: "What is the plan?", created: 1 },
    { id: "m2", role: "assistant", text: "Ship it.", created: 2 },
  ],
}

const LINK: ShareLink = {
  id: "s1",
  url: "/shared/token-1",
  createdAt: 1000,
  expiresAt: 2000,
}

function renderShared(
  client: { sharedChat: (token: string) => Promise<SharedChat> },
  token = "token-1",
) {
  return render(
    <I18nProvider locale="en">
      <MemoryRouter initialEntries={[`/shared/${token}`]}>
        <Routes>
          <Route path="/shared/:token" element={<SharedChatPage client={client} />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

describe("shared chat page (#58)", () => {
  it("renders the transcript read-only with the expiry note", async () => {
    const client = { sharedChat: vi.fn(async () => CHAT) }
    renderShared(client)

    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Planning notes" })).toBeInTheDocument()
    expect(screen.getByText("What is the plan?")).toBeInTheDocument()
    expect(screen.getByText("Ship it.")).toBeInTheDocument()
    expect(screen.getByTestId("shared-chat-expiry")).toHaveTextContent("expires")
    // No composer: the view is read-only.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(client.sharedChat).toHaveBeenCalledWith("token-1")
  })

  it("shows the unavailable note for an unknown or expired link", async () => {
    const client = {
      sharedChat: vi.fn(async () => {
        throw new ApiError(404, "nope", "share_unknown")
      }),
    }
    renderShared(client)
    expect(await screen.findByTestId("shared-chat-unavailable")).toHaveTextContent(
      "This link is not available",
    )
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
  })

  it("offers a retry after a transport failure", async () => {
    const sharedChat = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(503, "down"))
      .mockResolvedValueOnce(CHAT)
    renderShared({ sharedChat })

    const retry = await screen.findByRole("button", { name: "Retry" })
    await userEvent.click(retry)
    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    expect(sharedChat).toHaveBeenCalledTimes(2)
  })
})

describe("share chat button (#58)", () => {
  function fakeClient(status: ShareLinkStatus = { share: null }) {
    return {
      shareStatus: vi.fn(async () => status),
      createShare: vi.fn(async () => LINK),
      revokeShare: vi.fn(async () => ({ ok: true as const })),
    }
  }

  const renderButton = (client: ReturnType<typeof fakeClient>) =>
    render(
      <I18nProvider locale="en">
        <ShareChatButton sessionID="ses_1" client={client} />
      </I18nProvider>,
    )

  it("mints a link, shows the URL once and copies it", async () => {
    const client = fakeClient()
    renderButton(client)

    await userEvent.click(screen.getByTestId("share-chat"))
    await userEvent.click(await screen.findByRole("button", { name: "Create a share link" }))

    const url = await screen.findByTestId("share-chat-url")
    expect(url).toHaveValue(`${window.location.origin}/shared/token-1`)
    expect(client.createShare).toHaveBeenCalledWith("ses_1")

    await userEvent.click(screen.getByRole("button", { name: "Copy" }))
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      `${window.location.origin}/shared/token-1`,
    )
  })

  it("shows an existing link without its URL and revokes it", async () => {
    const client = fakeClient({ share: { id: "s1", createdAt: 1000, expiresAt: 2000 } })
    renderButton(client)

    await userEvent.click(screen.getByTestId("share-chat"))
    expect(await screen.findByTestId("share-chat-active")).toBeInTheDocument()
    expect(screen.queryByTestId("share-chat-url")).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId("share-chat-revoke"))
    await waitFor(() => expect(screen.getByTestId("share-chat-idle")).toBeInTheDocument())
    expect(client.revokeShare).toHaveBeenCalledWith("s1")
  })

  it("reports a failed status read and retries", async () => {
    const client = fakeClient()
    client.shareStatus.mockRejectedValueOnce(new ApiError(500, "boom"))
    renderButton(client)

    await userEvent.click(screen.getByTestId("share-chat"))
    expect(await screen.findByTestId("share-chat-failed")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("share-chat-idle")).toBeInTheDocument()
    expect(client.shareStatus).toHaveBeenCalledTimes(2)
  })

  it("closes on Escape and returns focus to the trigger", async () => {
    renderButton(fakeClient())
    const trigger = screen.getByTestId("share-chat")
    await userEvent.click(trigger)
    await screen.findByTestId("share-chat-idle")

    await userEvent.keyboard("{Escape}")
    expect(screen.queryByTestId("share-chat-panel")).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })
})
