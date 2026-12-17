import { describe, expect, it } from "vitest"
import { EVENT } from "@openchat/contracts"
import { openEvents, login, makeServer } from "./helpers"
import {
  FAKE_DOCUMENT_ARTIFACT_ID,
  FAKE_DOCUMENT_MESSAGE_ID,
  FAKE_DOCUMENT_SESSION_ID,
} from "../../../packages/opencode/src/fake-seed"

const PATH = "/api/__fake/artifact-part"
const summary = {
  documentID: "123e4567-e89b-12d3-a456-426614174000",
  versionID: "123e4567-e89b-12d3-a456-426614174001",
  version: 2,
  kind: "html-email" as const,
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    sessionID: FAKE_DOCUMENT_SESSION_ID,
    messageID: FAKE_DOCUMENT_MESSAGE_ID,
    artifactID: FAKE_DOCUMENT_ARTIFACT_ID,
    title: "Version two",
    mime: "text/html; charset=utf-8",
    document: summary,
    ...overrides,
  }
}

describe("fake artifact-part control", () => {
  it("is session-guarded and rejects incomplete input", async () => {
    const server = makeServer({ seedDocumentParts: true })
    expect((await server.app.request(PATH, {
      method: "POST",
      headers: { "content-type": "application/json" },
    })).status).toBe(401)
    const cookie = await login(server)
    const post = (payload: unknown) => server.app.request(PATH, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
    expect((await post(body({ sessionID: "" }))).status).toBe(400)
    expect((await post(body({ messageID: "msg_unknown" }))).status).toBe(400)
    expect((await post(body({ document: { version: 0 } }))).status).toBe(201)
  })

  it("stores the part and publishes the same live event as a real write", async () => {
    const server = makeServer({ seedDocumentParts: true })
    const cookie = await login(server)
    const stream = await openEvents(server, cookie)
    const response = await server.app.request(PATH, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body()),
    })
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({
      type: "artifact",
      artifactID: FAKE_DOCUMENT_ARTIFACT_ID,
      document: summary,
    })
    const event = await stream.waitFor((entry) => entry.type === EVENT.artifact)
    expect(event.data).toMatchObject({
      sessionID: FAKE_DOCUMENT_SESSION_ID,
      messageID: FAKE_DOCUMENT_MESSAGE_ID,
      document: summary,
    })
    const messages = await server.backend.listMessages(FAKE_DOCUMENT_SESSION_ID)
    const parts = messages.find((message) => message.id === FAKE_DOCUMENT_MESSAGE_ID)?.parts
    expect(parts?.filter((part) => part.type === "artifact")).toHaveLength(2)
    await stream.close()
  })
})
