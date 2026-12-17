import type { EventEnvelope, Message } from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import { applyEvent } from "../src/state/fold"

const envelope = (data: Record<string, unknown>, id = "evt_a"): EventEnvelope => ({
  id,
  created: 1000,
  type: EVENT.artifact,
  data,
})

const document = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 1,
  kind: "html-email" as const,
}

const data = {
  sessionID: "ses_1",
  messageID: "msg_1",
  partID: `artifact-${document.versionID}`,
  artifactID: "a".repeat(64),
  title: "Quarterly mail",
  mime: "text/html; charset=utf-8",
  document,
}

const message = (parts: Message["parts"] = []): Message => ({
  id: "msg_1",
  sessionID: "ses_1",
  role: "assistant",
  parts,
  created: 1,
  status: "streaming",
})

describe("artifact event fold", () => {
  it("appends a document part to the named message", () => {
    const next = applyEvent([message()], envelope(data))
    expect(next[0]?.parts).toEqual([{
      type: "artifact",
      id: `artifact-${document.versionID}`,
      artifactID: data.artifactID,
      title: data.title,
      mime: data.mime,
      document,
    }])
  })

  it("creates the message when the receipt arrives first", () => {
    const next = applyEvent([], envelope(data))
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ id: "msg_1", sessionID: "ses_1", role: "assistant" })
    expect(next[0]?.parts).toHaveLength(1)
  })

  it("does not duplicate a replayed version", () => {
    const once = applyEvent([message()], envelope(data))
    const twice = applyEvent(once, envelope(data, "evt_b"))
    expect(twice).toBe(once)
    expect(twice[0]?.parts).toHaveLength(1)
  })

  it("accepts a nested part payload and drops malformed ones", () => {
    const nested = applyEvent([message()], envelope({
      ...data,
      part: {
        id: "part_2",
        artifactID: data.artifactID,
        title: "Nested",
        document: { ...document, kind: "markdown" },
      },
    }))
    expect(nested[0]?.parts[0]).toMatchObject({ id: "part_2", document: { kind: "markdown" } })
    expect(applyEvent([message()], envelope({ ...data, messageID: 1 }))[0]?.parts).toEqual([])
    // A malformed summary is dropped; the artifact part itself stays usable.
    const hostile = applyEvent([message()], envelope({ ...data, document: { ...document, kind: "html" } }))
    expect(hostile[0]?.parts[0]).toMatchObject({ type: "artifact", artifactID: data.artifactID })
    expect((hostile[0]?.parts[0] as { document?: unknown }).document).toBeUndefined()
  })

  it("keeps a document summary read from a message snapshot", () => {
    const completed: EventEnvelope = {
      id: "evt_done",
      created: 2,
      type: EVENT.messageCompleted,
      data: {
        messageID: "msg_1",
        status: "complete",
        message: {
          id: "msg_1",
          status: "complete",
          parts: [{ type: "artifact", ...data, id: "part_3" }],
        },
      },
    }
    const next = applyEvent([message()], completed)
    expect(next[0]?.parts[0]).toMatchObject({ type: "artifact", id: "part_3", document })
    expect(next[0]?.status).toBe("complete")
  })
})
