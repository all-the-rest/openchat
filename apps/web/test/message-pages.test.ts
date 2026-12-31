import type { Message } from "@openchat/contracts"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError, request } from "../src/api/transport"
import { listMessagePage, olderPrefix, parseMessagePage, prependPage, reconcilePage } from "../src/chat/message-pages"

vi.mock("../src/api/transport", async importOriginal => {
  const actual = await importOriginal<typeof import("../src/api/transport")>()
  return { ...actual, request: vi.fn() }
})
const read = vi.mocked(request)
const row = (id: string, text = id, status: Message["status"] = "complete"): Message => ({
  id, sessionID: "s", role: "assistant", parts: [{ type: "text", id: `p-${id}`, text }], created: 1, status,
})
const ids = (messages: Message[]) => messages.map(message => message.id)

beforeEach(() => read.mockReset())

describe("bounded message pages", () => {
  it("rejects malformed, duplicate or wrong-session rows without advancing", () => {
    expect(() => parseMessagePage({ messages: [row("a"), row("a")], nextBefore: "b" }, "s")).toThrow()
    expect(() => parseMessagePage({ messages: [{ ...row("a"), sessionID: "other" }], nextBefore: null }, "s")).toThrow()
    expect(() => parseMessagePage({ messages: [{ ...row("a"), parts: [{}] }], nextBefore: null }, "s")).toThrow()
    expect(() => parseMessagePage({ messages: [], nextBefore: "" }, "s")).toThrow()
    expect(parseMessagePage({ messages: [], nextBefore: "earlier" }, "s")).toEqual({ messages: [], nextBefore: "earlier" })
  })
  it("retains future part identity for the existing localized fallback without its payload", () => {
    const future = { ...row("a"), parts: [{ type: "future", id: "p-future", detail: "synthetic future payload" }] }
    const parsed = parseMessagePage({ messages: [future], nextBefore: null }, "s")
    expect(parsed.messages[0]?.parts).toEqual([{ type: "future", id: "p-future" }])
    expect(() => parseMessagePage({ messages: [{ ...row("a"), parts: [{ type: "text", id: "p" }] }], nextBefore: null }, "s")).toThrow()
  })
  it("retries fewer turns on 413 without falling back to an unbounded endpoint", async () => {
    read.mockRejectedValueOnce(new ApiError(413, "oversize")).mockResolvedValueOnce({ messages: [row("a")], nextBefore: null })
    expect(await listMessagePage("s", "old+cursor")).toEqual({ messages: [row("a")], nextBefore: null })
    expect(read.mock.calls.map(([url]) => url)).toEqual([
      "/api/sessions/s/messages/page?limit=20&before=old%2Bcursor",
      "/api/sessions/s/messages/page?limit=10&before=old%2Bcursor",
    ])
  })
  it("rejects the same cursor and exposes unsupported instead of unbounded fallback", async () => {
    read.mockResolvedValueOnce({ messages: [], nextBefore: "same" })
    await expect(listMessagePage("s", "same")).rejects.toThrow()
    read.mockRejectedValueOnce(new ApiError(501, "unsupported"))
    await expect(listMessagePage("s")).rejects.toThrow("unsupported")
    expect(read).toHaveBeenCalledTimes(2)
  })
  it("prepends older chronological rows without duplicating live messages", () => {
    expect(ids(prependPage([row("b"), row("c")], [row("a"), row("b")]))).toEqual(["a", "b", "c"])
  })
  it("retains contiguous older pages on overlapping resync and drops changed non-overlapping rows", () => {
    const before = [row("a"), row("b"), row("c", "old", "streaming")]
    const current = [before[0]!, before[1]!, row("c", "live", "streaming"), row("d")]
    let latest = [row("b"), row("c", "finished")]
    expect(ids(reconcilePage(before, current, latest, olderPrefix(before, latest)))).toEqual(["a", "b", "c", "d"])
    expect(reconcilePage(before, current, latest, olderPrefix(before, latest))[2]?.status).toBe("complete")
    latest = [row("e"), row("f")]
    expect(ids(reconcilePage(before, current, latest, olderPrefix(before, latest)))).toEqual(["e", "f", "d"])
  })
})
