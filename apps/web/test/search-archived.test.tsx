import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderSearch, response } from "./search-helpers"

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  listSessions: vi.fn(async () => []),
  setSessionFlags: vi.fn(async () => ({ id: "ses_9" })),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

beforeEach(() => {
  mocks.search.mockReset()
  mocks.setSessionFlags.mockClear()
})

describe("search archived hits (#80)", () => {
  it("marks an archived chat hit and unarchives it from the result", async () => {
    const user = userEvent.setup()
    mocks.search.mockResolvedValue(
      response({
        query: "alpha",
        available: ["chats"],
        groups: [
          {
            source: "chats",
            state: "ok",
            total: 1,
            hits: [
              {
                source: "chats",
                id: "chat-ses_9",
                title: "Alpha archived chat",
                sessionID: "ses_9",
                archived: true,
              },
            ],
          },
        ],
      }),
    )
    renderSearch("/search?scope=all&q=alpha")

    expect(await screen.findByTestId("search-archived-badge")).toHaveTextContent("Archived")
    const button = screen.getByTestId("search-unarchive")
    expect(button).toHaveAccessibleName("Unarchive Alpha archived chat")
    await user.click(button)
    await waitFor(() =>
      expect(mocks.setSessionFlags).toHaveBeenCalledWith("ses_9", { archived: false }),
    )
    // The hit drops its marker and action at once, not on the next refresh.
    await waitFor(() => expect(screen.queryByTestId("search-archived-badge")).toBeNull())
    expect(screen.queryByTestId("search-unarchive")).toBeNull()
    // Focus lands on the hit's title link (which stays), not on <body>.
    expect(screen.getByRole("link", { name: /Alpha archived chat/ })).toHaveFocus()
  })
})
