import { expect } from "vitest"
import { gen, property } from "@anomaly/tear/pbt"
import type { Gen } from "@anomaly/tear/pbt"
import { propTest } from "@anomaly/tear/pbt/vitest"
import type { Message, ToolPart } from "@openchat/contracts"
import { BackendError } from "../src/errors"
import {
  hansToolOutputIsError,
  normalizeAgents,
  normalizeMessages,
  normalizeSessionList,
  serializeArguments,
} from "../src/hans-normalize"
import { normalizeAutomation } from "../src/hans-schedules"
import { hansBackend, jsonResponse } from "./hans-helpers"

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

const genScalar: Gen<Json> = gen.oneOf(
  gen.constant(null),
  gen.bool(),
  gen.int({ min: -1_000, max: 1_000 }),
  gen.string({ minLength: 0, maxLength: 12 }),
)
const genJson: Gen<Json> = gen.recursive<Json>(
  genScalar,
  (self) =>
    gen.oneOf(
      gen.array(self, { maxLength: 3 }),
      gen.dictionary(gen.string({ minLength: 1, maxLength: 5 }), self, { maxLength: 3 }),
    ),
  { maxDepth: 2 },
)

function toolParts(messages: Message[]): ToolPart[] {
  return messages.flatMap((message) =>
    message.parts.filter((part): part is ToolPart => part.type === "tool"),
  )
}

propTest(
  "Hans normalizers tolerate malformed and variant payloads deterministically",
  { maxRuns: 80 },
  property(genJson, (payload) => {
    const sessions = normalizeSessionList(payload, "/workspace")
    for (const session of sessions) {
      if (typeof session.id !== "string" || session.id.length === 0) {
        throw new Error("session id must be a non-empty string")
      }
      if (typeof session.title !== "string" || session.directory !== "/workspace") {
        throw new Error("session fields must normalize to contract strings")
      }
      if (!Number.isFinite(session.created) || !Number.isFinite(session.updated)) {
        throw new Error("session timestamps must stay finite")
      }
      if (session.branchOf !== undefined && session.branchOf.length === 0) {
        throw new Error("branchOf must be non-empty when present")
      }
      if (
        session.branchBefore !== undefined &&
        (!session.branchOf || session.branchBefore.length === 0)
      ) {
        throw new Error("branchBefore must accompany branchOf and be non-empty")
      }
      if (session.usage !== undefined) {
        if (
          !Number.isFinite(session.usage.input) ||
          !Number.isFinite(session.usage.output) ||
          !Number.isFinite(session.usage.reasoning) ||
          !Number.isFinite(session.usage.cache.read) ||
          !Number.isFinite(session.usage.cache.write)
        ) {
          throw new Error("usage counters must stay finite when reported")
        }
      }
    }

    const agents = normalizeAgents(payload)
    for (const agent of agents) {
      if (typeof agent.id !== "string" || agent.name !== agent.id) {
        throw new Error("agent ids must be preserved as names")
      }
    }

    const schedule = normalizeAutomation(payload, "session-fallback")
    if (schedule && (!schedule.id || !Number.isFinite(schedule.runCount))) {
      throw new Error("schedule must carry an id and numeric run count")
    }

    const first = normalizeMessages(payload, "ses_prop")
    const second = normalizeMessages(payload, "ses_prop")
    expect(second).toEqual(first)
    for (const message of first) {
      if (!message.id || message.sessionID !== "ses_prop") {
        throw new Error("message id and session must be preserved")
      }
      for (const part of message.parts) {
        if (!part.id) throw new Error("every part must have an id")
        if (part.type === "tool") {
          if (!part.callID || !part.name) throw new Error("tool parts need callID and name")
          if (part.status === "error" && part.output !== undefined) {
            throw new Error("error tool parts must not carry output")
          }
          if (part.status === "success" && part.error !== undefined) {
            throw new Error("successful tool parts must not carry an error")
          }
        }
      }
    }
  }),
)

propTest(
  "every Hans tool_calls entry maps to exactly one stable ToolPart with preserved ids",
  { maxRuns: 80 },
  property(
    gen.array(
      gen.record({
        content: gen.string({ minLength: 0, maxLength: 16 }),
        calls: gen.array(
          gen.record({
            name: gen.oneOf(
              gen.constant("bash"),
              gen.string({ minLength: 0, maxLength: 10 }),
            ),
            arguments: genJson,
            output: gen.oneOf(
              gen.string({ minLength: 0, maxLength: 12 }).map((text) => `Error: ${text}`),
              gen.string({ minLength: 0, maxLength: 12 }),
            ),
          }),
          { maxLength: 4 },
        ),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    (rows) => {
      const expected: Array<{
        callID: string
        messageID: string
        name: string
        input: string
        content: string
      }> = []
      const rawMessages: unknown[] = []
      const expectedMessageIDs: string[] = []
      let nextID = 1
      rows.forEach((row, rowIndex) => {
        const messageID = String(nextID++)
        expectedMessageIDs.push(messageID)
        const calls = row.calls.map((call, callIndex) => {
          const callID = `call_${rowIndex}_${callIndex}`
          expected.push({
            callID,
            messageID,
            name: call.name.length > 0 ? call.name : "tool",
            input: serializeArguments(call.arguments),
            content: call.output,
          })
          return {
            id: callID,
            name: call.name,
            arguments: call.arguments,
          }
        })
        rawMessages.push({
          id: messageID,
          role: "assistant",
          content: row.content,
          tool_calls: calls,
          created_at: 1_000 + rowIndex,
        })
        row.calls.forEach((call, callIndex) => {
          rawMessages.push({
            id: nextID++,
            role: "tool",
            tool_call_id: `call_${rowIndex}_${callIndex}`,
            name: call.name,
            content: call.output,
            created_at: 2_000 + rowIndex,
          })
        })
      })

      const messages = normalizeMessages(rawMessages, "ses_prop")
      const again = normalizeMessages(rawMessages, "ses_prop")
      expect(again).toEqual(messages)
      const tools = toolParts(messages)
      const expectedIDs = expected.map((entry) => entry.callID)
      const actualIDs = tools.map((part) => part.callID)
      expect(actualIDs.sort()).toEqual(expectedIDs.sort())
      if (messages.map((message) => message.id).join(",") !== expectedMessageIDs.join(",")) {
        throw new Error("assistant message ids were not preserved")
      }
      const owners = new Map<string, string>()
      for (const message of messages) {
        for (const part of message.parts) {
          if (part.type === "tool") owners.set(part.callID, message.id)
        }
      }

      for (const entry of expected) {
        const matches = tools.filter((part) => part.callID === entry.callID)
        if (matches.length !== 1) {
          throw new Error(`expected one ToolPart for ${entry.callID}, got ${matches.length}`)
        }
        if (owners.get(entry.callID) !== entry.messageID) {
          throw new Error(`ToolPart ${entry.callID} landed on the wrong message`)
        }
        const part = matches[0] as ToolPart
        const status = hansToolOutputIsError(entry.content) ? "error" : "success"
        if (part.id !== entry.callID) throw new Error("tool part id changed")
        if (part.name !== entry.name) throw new Error("tool name changed")
        if (part.status !== status) {
          throw new Error(`tool status for ${entry.callID} was ${part.status}, expected ${status}`)
        }
        if (part.input !== undefined && part.input !== entry.input) {
          throw new Error("tool input did not preserve arguments")
        }
        if (status === "error") {
          if (part.error !== entry.content || part.output !== undefined) {
            throw new Error("failed tool result must map to error only")
          }
        } else if (part.output !== entry.content || part.error !== undefined) {
          throw new Error("successful tool result must map to output only")
        }
      }
      void expectedIDs
    },
  ),
)

propTest(
  "Hans backend methods surface malformed responses only as BackendError",
  { maxRuns: 60 },
  property(gen.int({ min: 0, max: 8 }), genJson, async (operation, payload) => {
    const { backend } = hansBackend(() => jsonResponse(payload))
    try {
      if (operation === 0) {
        const sessions = await backend.listSessions()
        for (const session of sessions) {
          if (typeof session.id !== "string" || session.id.length === 0) {
            throw new Error("listSessions returned an invalid id")
          }
        }
      } else if (operation === 1) {
        const messages = await backend.listMessages("s1")
        for (const message of messages) {
          if (typeof message.id !== "string" || message.id.length === 0) {
            throw new Error("listMessages returned an invalid id")
          }
        }
      } else if (operation === 2) {
        const agents = await backend.listAgents()
        for (const agent of agents) {
          if (typeof agent.id !== "string" || agent.id.length === 0) {
            throw new Error("listAgents returned an invalid id")
          }
        }
      } else if (operation === 3) {
        await backend.listSchedules("s1")
      } else if (operation === 4) {
        await backend.info()
      } else if (operation === 5) {
        await backend.createSession({ title: "x", directory: "/workspace" })
      } else if (operation === 6) {
        const context = await backend.sessionContext("s1")
        if (typeof context.streaming !== "boolean") {
          throw new Error("sessionContext must carry a boolean streaming flag")
        }
      } else if (operation === 7) {
        const entries = await backend.listInbox("s1")
        for (const entry of entries) {
          if (!entry.id || entry.sessionID !== "s1" || entry.kind !== "user") {
            throw new Error("listInbox returned an invalid entry")
          }
        }
      } else {
        const outcome = await backend.compact("s1")
        if (outcome.status !== "ended" || !outcome.id) {
          throw new Error("compact returned an invalid outcome")
        }
      }
    } catch (error) {
      if (!(error instanceof BackendError)) {
        throw new Error(`non-BackendError thrown: ${String(error)}`)
      }
    }
  }),
)
