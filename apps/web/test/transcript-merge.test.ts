import type { Message } from "@openchat/contracts"
import { describe, expect, it } from "vitest"

import { mergeWhileLoading } from "../src/chat/transcript-merge"

function message(id: string, text: string, status: Message["status"] = "complete"): Message {
  return {
    id,
    sessionID: "ses_1",
    role: "assistant",
    parts: [{ type: "text", id: `part_${id}`, text }],
    created: 1,
    status,
  }
}

describe("mergeWhileLoading", () => {
  it("returns the snapshot unchanged when nothing changed locally", () => {
    const before = [message("m1", "loaded")]
    const loaded = [message("m1", "loaded"), message("m2", "newer")]
    expect(mergeWhileLoading(before, before, loaded)).toEqual(loaded)
  })

  it("keeps a message added while the load was in flight", () => {
    const before = [message("m1", "old")]
    const optimistic = message("local", "sent during load")
    const current = [...before, optimistic]
    const loaded = [message("m1", "old")]
    expect(mergeWhileLoading(before, current, loaded)).toEqual([...loaded, optimistic])
  })

  it("keeps local streamed updates over a staler snapshot", () => {
    const before = [message("m1", "", "streaming")]
    const streamed = message("m1", "delta so far", "streaming")
    const current = [streamed]
    const loaded = [message("m1", "", "streaming")]
    // Same id: the local version is newer than the response and wins in place.
    expect(mergeWhileLoading(before, current, loaded)).toEqual([streamed])
  })

  it("does not resurrect a message removed locally (rolled-back send)", () => {
    const before = [message("m1", "kept"), message("local", "failed send")]
    const current = [before[0]!]
    const loaded = [message("m1", "kept"), message("local", "failed send")]
    expect(mergeWhileLoading(before, current, loaded)).toEqual([message("m1", "kept")])
  })

  it("appends messages the snapshot does not know in local order", () => {
    const before: Message[] = []
    const first = message("a", "first")
    const second = message("b", "second")
    const loaded = [message("m1", "server")]
    expect(mergeWhileLoading(before, [first, second], loaded)).toEqual([
      ...loaded,
      first,
      second,
    ])
  })
})
