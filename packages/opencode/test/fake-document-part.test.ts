import { EVENT } from "@openchat/contracts"
import type { EventEnvelope } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import { FakeBackend } from "../src"
import {
  FAKE_DOCUMENT_ARTIFACT_ID,
  FAKE_DOCUMENT_MESSAGE_ID,
  FAKE_DOCUMENT_SESSION_ID,
  FAKE_DOCUMENT_VERSION_ID,
  FAKE_EDITOR_ARTIFACT_ID,
  FAKE_EDITOR_DOCUMENT_ID,
  FAKE_EDITOR_MESSAGE_ID,
  FAKE_EDITOR_SESSION_ID,
  FAKE_EMAIL_ARTIFACT_ID,
  FAKE_EMAIL_DOCUMENT_ID,
  FAKE_EMAIL_MESSAGE_ID,
  FAKE_EMAIL_SESSION_ID,
  FAKE_REVISION_ARTIFACT_ID,
  FAKE_REVISION_DOCUMENT_ID,
  FAKE_REVISION_MESSAGE_ID,
  FAKE_REVISION_SESSION_ID,
} from "../src/fake-seed"

const summary = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 2,
  kind: "html-email" as const,
}

async function nextEvent(backend: FakeBackend, action: () => void): Promise<EventEnvelope> {
  const controller = new AbortController()
  const iterator = backend.subscribe(controller.signal)[Symbol.asyncIterator]()
  const pending = iterator.next()
  action()
  const result = await Promise.race([
    pending,
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error("no event")), 1000),
    ),
  ])
  controller.abort()
  return result.value
}

describe("fake document parts", () => {
  it("seeds one chat with a read-only document part", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const sessions = await backend.listSessions()
    expect(sessions.some((session) => session.id === FAKE_DOCUMENT_SESSION_ID)).toBe(true)
    const messages = await backend.listMessages(FAKE_DOCUMENT_SESSION_ID)
    const part = messages.find((message) => message.id === FAKE_DOCUMENT_MESSAGE_ID)
      ?.parts.find((entry) => entry.type === "artifact")
    expect(part).toMatchObject({
      type: "artifact",
      artifactID: FAKE_DOCUMENT_ARTIFACT_ID,
      document: { version: 1, kind: "html-email" },
    })
    expect(part?.id).toBe(`artifact-${FAKE_DOCUMENT_VERSION_ID}`)
  })

  it("seeds the editable markdown chat separately, without parts on the slice-2 chat", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const sessions = await backend.listSessions()
    expect(sessions.some((session) => session.id === FAKE_EDITOR_SESSION_ID)).toBe(true)

    const messages = await backend.listMessages(FAKE_EDITOR_SESSION_ID)
    const part = messages
      .find((message) => message.id === FAKE_EDITOR_MESSAGE_ID)
      ?.parts.find((entry) => entry.type === "artifact")
    expect(part).toMatchObject({
      type: "artifact",
      artifactID: FAKE_EDITOR_ARTIFACT_ID,
      document: { version: 1, kind: "markdown" },
    })

    const htmlParts = (await backend.listMessages(FAKE_DOCUMENT_SESSION_ID))
      .flatMap((message) => message.parts)
      .filter((entry) => entry.type === "artifact")
    expect(htmlParts).toHaveLength(1)
  })

  it("seeds the revision-loop chat with its own lineage", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const sessions = await backend.listSessions()
    expect(sessions.some((session) => session.id === FAKE_REVISION_SESSION_ID)).toBe(true)

    const messages = await backend.listMessages(FAKE_REVISION_SESSION_ID)
    const part = messages
      .find((message) => message.id === FAKE_REVISION_MESSAGE_ID)
      ?.parts.find((entry) => entry.type === "artifact")
    expect(part).toMatchObject({
      type: "artifact",
      artifactID: FAKE_REVISION_ARTIFACT_ID,
      document: { version: 1, kind: "markdown" },
    })
    // The editor spec mutates its lineage serially; this one must stay apart.
    expect(part?.document?.documentID).toBe(FAKE_REVISION_DOCUMENT_ID)
    expect(part?.document?.documentID).not.toBe(FAKE_EDITOR_DOCUMENT_ID)
  })

  it("seeds the email host-card chat with its own html-email lineage", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const messages = await backend.listMessages(FAKE_EMAIL_SESSION_ID)
    const part = messages
      .find((message) => message.id === FAKE_EMAIL_MESSAGE_ID)
      ?.parts.find((entry) => entry.type === "artifact")
    expect(part).toMatchObject({
      type: "artifact",
      artifactID: FAKE_EMAIL_ARTIFACT_ID,
      document: { version: 1, kind: "html-email" },
    })
    expect(part?.document?.documentID).toBe(FAKE_EMAIL_DOCUMENT_ID)
  })

  it("emits a live artifact event and stores the part on an assistant message", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const event = await nextEvent(backend, () => {
      const part = backend.addArtifactPart(FAKE_DOCUMENT_SESSION_ID, FAKE_DOCUMENT_MESSAGE_ID, {
        artifactID: "b".repeat(64),
        title: "Version two",
        mime: "text/html; charset=utf-8",
        document: summary,
      })
      expect(part?.document).toEqual(summary)
    })
    expect(event.type).toBe(EVENT.artifact)
    expect(event.data).toMatchObject({
      sessionID: FAKE_DOCUMENT_SESSION_ID,
      messageID: FAKE_DOCUMENT_MESSAGE_ID,
      artifactID: "b".repeat(64),
      title: "Version two",
      document: summary,
    })
    const messages = await backend.listMessages(FAKE_DOCUMENT_SESSION_ID)
    const parts = messages.find((message) => message.id === FAKE_DOCUMENT_MESSAGE_ID)?.parts
    expect(parts?.filter((part) => part.type === "artifact")).toHaveLength(2)
  })

  it("refuses an unknown or non-assistant message", () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000, seedDocumentParts: true })
    const spec = { artifactID: "c".repeat(64), title: "No" }
    expect(backend.addArtifactPart(FAKE_DOCUMENT_SESSION_ID, "msg_missing", spec)).toBeNull()
    expect(backend.addArtifactPart(FAKE_DOCUMENT_SESSION_ID, "msg_document_parts_user", spec))
      .toBeNull()
  })

  it("does not seed the fixture unless asked", async () => {
    const backend = new FakeBackend({ delayMs: 0, now: () => 1000 })
    expect(await backend.listSessions()).toEqual([])
  })
})
