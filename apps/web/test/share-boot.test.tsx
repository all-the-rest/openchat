import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SharedChat } from "@openchat/contracts"
import App from "../src/App"

/**
 * Cold anonymous boot of a share link: the route must render without calling
 * `/api/auth/me`. That endpoint runs behind the Authentik gate, so an
 * anonymous call would receive the gate's redirect/HTML and strand the page on
 * BootError; the share read itself is the bearer credential.
 */

const CHAT: SharedChat = {
  title: "Shared notes",
  createdAt: 1_700_000_000_000,
  expiresAt: 1_800_000_000_000,
  messages: [{ id: "m1", role: "user", text: "hello", created: 1 }],
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState({}, "", "/")
})

describe("share-route boot", () => {
  it("renders the shared chat without an /api/auth/me call", async () => {
    window.history.pushState({}, "", "/shared/token-1")
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/share/token-1") {
        return new Response(JSON.stringify(CHAT), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      throw new Error(`unexpected request: ${url}`)
    })
    vi.stubGlobal("fetch", fetchMock)

    render(
      <MemoryRouter initialEntries={["/shared/token-1"]}>
        <App />
      </MemoryRouter>,
    )

    // The route is lazy and the suite runs many workers: 1 s is too tight.
    expect(
      await screen.findByTestId("shared-chat", {}, { timeout: 5_000 }),
    ).toHaveTextContent("Shared notes")
    // The share read is the only network call: no auth bootstrap, no reload.
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/share/token-1"])
  })
})
