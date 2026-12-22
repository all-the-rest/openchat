import { describe, expect, it } from "vitest"
import { createSanitizer } from "../src/hans-sanitize"
import { translateHansGlobalEvent } from "../src/hans-global-translate"

const sanitize = createSanitizer(["s3cret-pw"])
const frame = (type: string, data: Record<string, unknown>) => ({ type, data })

describe("Hans browser event translation", () => {
  it("forwards frame ids and viewport metadata only", () => {
    const event = translateHansGlobalEvent(
      frame("browser.frame", {
        sessionId: "s1",
        frameID: "frm_1",
        tabID: "tab_1",
        attachmentID: "att_1",
        width: 1280,
        height: 720,
        seq: 4,
        url: "https://example.com/private",
        pageContent: "<html>secret page</html>",
        password: "s3cret-pw",
      }),
      sanitize,
    )
    expect(event).toEqual({
      type: "browser.frame",
      data: {
        sessionID: "s1",
        frameID: "frm_1",
        tabID: "tab_1",
        attachmentID: "att_1",
        width: 1280,
        height: 720,
        seq: 4,
      },
    })
    expect(JSON.stringify(event)).not.toContain("example.com")
    expect(JSON.stringify(event)).not.toContain("s3cret-pw")
  })

  it("drops a frame without its frame or tab id", () => {
    expect(
      translateHansGlobalEvent(frame("browser.frame", { sessionId: "s1", tabID: "t" }), sanitize),
    ).toBeUndefined()
    expect(
      translateHansGlobalEvent(
        frame("browser.frame", { sessionId: "s1", frameID: "f", tabID: "x".repeat(201) }),
        sanitize,
      ),
    ).toBeUndefined()
  })

  it("forwards the control lease without extra fields", () => {
    const event = translateHansGlobalEvent(
      frame("browser.control", {
        sessionId: "s1",
        control: "owner",
        status: "granted",
        attachmentId: "att_1",
        leaseExpiresAt: 1730000000000,
        owner: "u_secret",
      }),
      sanitize,
    )
    expect(event).toEqual({
      type: "browser.control",
      data: {
        sessionID: "s1",
        control: "owner",
        attachmentID: "att_1",
        status: "granted",
        leaseExpiresAt: 1730000000000,
      },
    })
    expect(
      translateHansGlobalEvent(frame("browser.control", { sessionId: "s1", control: "other" }), sanitize),
    ).toBeUndefined()
  })

  it("forwards attachment lifecycle ids", () => {
    expect(
      translateHansGlobalEvent(
        frame("attachment.attached", {
          sessionId: "s1",
          attachmentId: "att_1",
          surface: "browser",
          role: "viewer",
          seq: 2,
          username: "u_owner",
        }),
        sanitize,
      ),
    ).toEqual({
      type: "attachment.attached",
      data: { sessionID: "s1", attachmentID: "att_1", surface: "browser", role: "viewer", seq: 2 },
    })

    expect(
      translateHansGlobalEvent(
        frame("attachment.replaced", {
          sessionId: "s1",
          attachmentId: "att_2",
          replacedAttachmentId: "att_1",
          surface: "browser",
          role: "controller",
        }),
        sanitize,
      ),
    ).toEqual({
      type: "attachment.replaced",
      data: {
        sessionID: "s1",
        attachmentID: "att_2",
        replacedAttachmentID: "att_1",
        surface: "browser",
        role: "controller",
      },
    })

    expect(
      translateHansGlobalEvent(
        frame("attachment.detached", {
          sessionId: "s1",
          attachmentId: "att_2",
          surface: "browser",
          reason: "client",
          url: "https://example.com",
        }),
        sanitize,
      ),
    ).toEqual({
      type: "attachment.detached",
      data: { sessionID: "s1", attachmentID: "att_2", surface: "browser", reason: "client" },
    })
  })

  it("sanitizes a secret inside an id and drops an unknown browser type", () => {
    const event = translateHansGlobalEvent(
      frame("attachment.attached", { sessionId: "s1", attachmentId: "att_s3cret-pw" }),
      sanitize,
    )
    expect(JSON.stringify(event)).not.toContain("s3cret-pw")
    expect(translateHansGlobalEvent(frame("browser.unknown", { sessionId: "s1" }), sanitize)).toBeUndefined()
  })
})
