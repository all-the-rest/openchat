import type { EventEnvelope, Message } from "@openchat/contracts"
import { EVENT } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import { applyEvent } from "../src/state/fold"

const envelope = (
  type: string,
  data: Record<string, unknown>,
  id = "evt_1",
  created = 1000,
): EventEnvelope => ({ id, created, type, data })

const assistant = (parts: Message["parts"] = []): Message => ({
  id: "msg_1",
  sessionID: "ses_1",
  role: "assistant",
  parts,
  created: 1,
  status: "streaming",
})

describe("canonical provider errors", () => {
  it("keeps one canonical provider error through the live event, completion snapshot and terminal failure", () => {
    const part = {
      type: "error" as const, id: "part_42", message: "Provider overloaded",
      code: "provider_error", retryable: true,
    }
    const data = { sessionID: "ses_1", messageID: "msg_1", message: part.message,
      code: part.code, retryable: part.retryable, part }
    const live = applyEvent([assistant()], envelope(EVENT.error, data, "evt_error"))
    const snapshot = envelope(EVENT.messageCompleted, {
      sessionID: "ses_1", messageID: "msg_1",
      message: { ...assistant([part]), status: "error" },
    }, "evt_complete")
    const completed = applyEvent(live, snapshot)
    const failed = applyEvent(completed, envelope(EVENT.executionFailed, {
      sessionID: "ses_1", messageID: "msg_1", message: part.message,
    }, "evt_failed"))
    expect(failed[0]?.parts).toEqual([part])
    expect(failed[0]?.status).toBe("error")
    expect(applyEvent(failed, envelope(EVENT.error, data, "evt_error"))[0]?.parts).toEqual([part])
    expect(applyEvent(failed, snapshot)[0]?.parts).toEqual([part])
  })

  it("preserves distinct canonical errors even within one message", () => {
    const first = { type: "error" as const, id: "part_42", message: "Provider overloaded" }
    const second = { ...first, id: "part_43", message: "Retry failed" }
    const apply = (messages: Message[], part: typeof first) => applyEvent(messages,
      envelope(EVENT.error, { sessionID: "ses_1", messageID: "msg_1", message: part.message, part }, part.id))
    const result = apply(apply([assistant()], first), second)
    expect(result[0]?.parts).toEqual([first, second])
  })
})
