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

function userMessage(id: string, text: string): Message {
  return { ...message(id, text), role: "user" }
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

  it("drops an optimistic user message the snapshot already persisted", () => {
    // The optimistic copy has a client id, the persisted one a server id:
    // without the text match the user message would appear twice, after the
    // answer (#154 M1).
    const before = [userMessage("u1", "earlier")]
    const optimistic = userMessage("local", "sent during load")
    const persisted = userMessage("u_server", "sent during load")
    const answer = message("a1", "the answer")
    const loaded = [before[0]!, persisted, answer]
    expect(mergeWhileLoading(before, [...before, optimistic], loaded)).toEqual(loaded)
  })

  it("reconciles one optimistic copy per identical snapshot copy", () => {
    const before: Message[] = []
    const first = userMessage("local1", "same text")
    const second = userMessage("local2", "same text")
    const persisted = userMessage("u_server", "same text")
    // Only one copy is persisted: the second send must stay visible.
    expect(mergeWhileLoading(before, [first, second], [persisted])).toEqual([
      persisted,
      second,
    ])
  })

  it("prefers a terminal snapshot over a local still-streaming copy", () => {
    // A reload is also the resync path after missed events: the local stream
    // may never complete, so a finished snapshot wins (#154 M2).
    const before = [message("m1", "", "streaming")]
    const local = message("m1", "partial", "streaming")
    const loaded = message("m1", "complete answer", "complete")
    expect(mergeWhileLoading(before, [local], [loaded])).toEqual([loaded])
  })
})
