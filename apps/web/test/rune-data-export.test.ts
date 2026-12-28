import type { Message } from "@openchat/contracts"
import { describe, expect, it, vi } from "vitest"
import { createDataExport } from "../src/rune/data-export"

const sessions = [
  { id: "ses_z", title: "Grüße!", created: 0 },
  { id: "ses_a", title: "", created: 86_400_000 },
]

function setup() {
  const listSessions = vi.fn(async () => sessions)
  const listMessages = vi.fn(async (sessionID: string): Promise<Message[]> => [
    {
      id: "msg",
      sessionID,
      role: "user",
      created: 0,
      status: "complete",
      parts: [{ type: "text", id: "part", text: sessionID }],
    },
  ])
  const saveBlob = vi.fn<(blob: Blob, filename: string) => void>()
  const run = createDataExport({ listSessions, listMessages, saveBlob })
  return { run, listSessions, listMessages, saveBlob }
}

const first = "# Grüße!\n\nDate: 1970-01-01\n\n## You said\n\nses_z\n"
const second = "# Untitled\n\nDate: 1970-01-02\n\n## You said\n\nses_a\n"

describe("Rune data export", () => {
  it.each([
    [{ scope: "session", sessionID: "ses_z" }, ["ses_z"], "gruesse.md", first],
    [{ scope: "session", sessionID: "ses_a" }, ["ses_a"], "untitled.md", second],
    [{ scope: "all" }, ["ses_z", "ses_a"], "openchat-export-all.md", `${first}\n---\n\n${second}`],
  ])("downloads exact Markdown for %o", async (intent, ids, filename, expected) => {
    const { run, listSessions, listMessages, saveBlob } = setup()
    expect(await run(intent, "en")).toBe("done")
    expect(listSessions).toHaveBeenCalledOnce()
    expect(listMessages.mock.calls.map(([id]) => id)).toEqual(ids)
    expect(saveBlob).toHaveBeenCalledOnce()
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), filename)
    const blob = saveBlob.mock.calls[0]![0]
    expect(blob.type).toBe("text/markdown;charset=utf-8")
    const bytes = new Uint8Array(await blob.arrayBuffer())
    expect(Array.from(bytes)).toEqual(Array.from(new TextEncoder().encode(String(expected))))
  })

  it.each([
    null,
    { scope: "all", url: "https://example.org" },
    { scope: "session", sessionID: "../messages" },
    { scope: "session", sessionID: "%2e%2e" },
    { scope: "session", sessionID: ["ses_z"] },
    { scope: "session", sessionID: "ses_missing" },
  ])("rejects malformed or unlisted intent %o", async (intent) => {
    const { run, listMessages, saveBlob } = setup()
    expect(await run(intent, "en")).toBe("error")
    expect(listMessages).not.toHaveBeenCalled()
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it.each([
    { scope: "all" },
    { scope: "session", sessionID: "ses_z" },
    { scope: "session", sessionID: "ses_a" },
  ])("rejects duplicate listed IDs before reading any transcript for %o", async (intent) => {
    const { run, listSessions, listMessages, saveBlob } = setup()
    listSessions.mockResolvedValueOnce([...sessions, { id: "ses_z", title: "Other", created: 1 }])
    expect(await run(intent, "en")).toBe("error")
    expect(listMessages).not.toHaveBeenCalled()
    expect(saveBlob).not.toHaveBeenCalled()
  })

  it("stops at a failed middle transcript without leaking errors or downloading a subset", async () => {
    const { run, listSessions, listMessages, saveBlob } = setup()
    listSessions.mockResolvedValueOnce([...sessions, { id: "last", title: "Last", created: 0 }])
    listMessages.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("private detail"))
    expect(await run({ scope: "all" }, "de")).toBe("error")
    expect(listMessages.mock.calls).toEqual([["ses_z"], ["ses_a"]])
    expect(saveBlob).not.toHaveBeenCalled()
    expect(await run({ scope: "all" }, "de")).toBe("done")
  })

  it("locks both scopes before the list resolves", async () => {
    const { run, listSessions, saveBlob } = setup()
    const pending = run({ scope: "all" }, "en")
    expect(await run({ scope: "session", sessionID: "ses_z" }, "en")).toBe("error")
    expect(await pending).toBe("done")
    expect(listSessions).toHaveBeenCalledOnce()
    expect(saveBlob).toHaveBeenCalledOnce()
  })
})
