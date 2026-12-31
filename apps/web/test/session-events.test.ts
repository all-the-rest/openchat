import { afterEach, describe, expect, it, vi } from "vitest"
import { broadcastSignOut, onRemoteSignOut } from "../src/auth/session-events"

/** Minimal in-process BroadcastChannel: delivers to every other live channel. */
class FakeChannel {
  static channels = new Set<FakeChannel>()
  onmessage: ((event: MessageEvent) => void) | null = null

  constructor(readonly name: string) {
    FakeChannel.channels.add(this)
  }

  postMessage(data: unknown): void {
    for (const channel of FakeChannel.channels) {
      if (channel !== this && channel.name === this.name) {
        channel.onmessage?.({ data } as MessageEvent)
      }
    }
  }

  close(): void {
    FakeChannel.channels.delete(this)
  }
}

afterEach(() => {
  FakeChannel.channels.clear()
  vi.unstubAllGlobals()
})

describe("cross-tab sign-out", () => {
  it("notifies the other tabs until the listener is removed", () => {
    vi.stubGlobal("BroadcastChannel", FakeChannel)
    const seen: string[] = []
    const stop = onRemoteSignOut(() => seen.push("signed-out"))

    broadcastSignOut()
    expect(seen).toEqual(["signed-out"])

    stop()
    broadcastSignOut()
    expect(seen).toEqual(["signed-out"])
  })

  it("degrades quietly without BroadcastChannel", () => {
    vi.stubGlobal("BroadcastChannel", undefined)
    expect(() => broadcastSignOut()).not.toThrow()
    const stop = onRemoteSignOut(() => {
      throw new Error("must not run")
    })
    expect(stop).toBeInstanceOf(Function)
    stop()
  })
})
