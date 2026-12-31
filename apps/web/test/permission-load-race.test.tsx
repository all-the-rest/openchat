import type { PermissionRequest } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { usePermissions } from "../src/chat/permissions"
import { FakeEventSource, latestEventSource } from "./fake-event-source"

const mocks = vi.hoisted(() => ({
  listPermissions: vi.fn(async (): Promise<PermissionRequest[]> => []),
  replyPermission: vi.fn(async () => undefined),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function source(): FakeEventSource {
  return latestEventSource()
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listPermissions.mockResolvedValue([])
  mocks.replyPermission.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("permission loading", () => {
  it("keeps a request asked while the initial list is still in flight", async () => {
    // The list snapshot is taken before the ask; resolving it later must not
    // overwrite the event-added request (the approval would silently vanish).
    let resolveList: (list: PermissionRequest[]) => void = () => {}
    mocks.listPermissions.mockReturnValue(
      new Promise<PermissionRequest[]>((resolve) => {
        resolveList = resolve
      }),
    )
    function Probe() {
      const permissions = usePermissions("ses_1")
      return <span data-testid="count">{permissions.requests.length}</span>
    }
    render(
      <EventStreamProvider>
        <Probe />
      </EventStreamProvider>,
    )

    source().emit("permission.asked", {
      sessionID: "ses_1", id: "per_2", tool: "bash", action: "Run tests",
    })
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"))
    await act(async () => resolveList([]))
    expect(screen.getByTestId("count")).toHaveTextContent("1")
  })
})
