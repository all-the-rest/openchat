import type { Message, SessionInfo } from "@openchat/contracts"
import type { SessionState } from "./fake-state"

/** Fixed ids so an E2E test can address the pair without depending on order. */
export const FAKE_SUBAGENT_PARENT_ID = "ses_subagent_parent"
export const FAKE_SUBAGENT_CHILD_ID = "ses_subagent_child"
export const FAKE_SUBAGENT_PARENT_TITLE = "Quarterly report review"
export const FAKE_SUBAGENT_CHILD_TITLE = "Agent: check the figures"

function message(
  id: string,
  sessionID: string,
  role: Message["role"],
  text: string,
  created: number,
): Message {
  return {
    id,
    sessionID,
    role,
    parts: [{ type: "text", id: `${id}_text`, text }],
    created,
    status: "complete",
  }
}

/**
 * One parent chat and one child session linked by `parentID`, for the nested
 * sidebar, the back link and the E2E suite. Both sides carry a finished turn,
 * so opening either session renders a transcript instead of an empty shell.
 */
export function subagentSeedSessions(workspace: string, created: number): SessionState[] {
  const parent: SessionInfo = {
    id: FAKE_SUBAGENT_PARENT_ID,
    title: FAKE_SUBAGENT_PARENT_TITLE,
    directory: workspace,
    created,
    updated: created + 2,
    pinned: false,
    archived: false,
    paused: false,
  }
  const child: SessionInfo = {
    id: FAKE_SUBAGENT_CHILD_ID,
    title: FAKE_SUBAGENT_CHILD_TITLE,
    directory: workspace,
    created: created + 1,
    updated: created + 3,
    pinned: false,
    archived: false,
    paused: false,
    parentID: parent.id,
  }

  return [
    {
      info: parent,
      messages: [
        message(
          "msg_subagent_parent_user",
          parent.id,
          "user",
          "Can you review the quarterly figures?",
          created,
        ),
        message(
          "msg_subagent_parent_assistant",
          parent.id,
          "assistant",
          "I will check the totals and hand the arithmetic to a subagent.",
          created + 1,
        ),
      ],
    },
    {
      info: child,
      messages: [
        message(
          "msg_subagent_child_user",
          child.id,
          "user",
          "Verify the revenue totals.",
          created + 1,
        ),
        message(
          "msg_subagent_child_assistant",
          child.id,
          "assistant",
          "Revenue matches the reported total.",
          created + 2,
        ),
      ],
    },
  ]
}


/** Upper bound for the fake long-transcript fixture (#92). */
export const LONG_TRANSCRIPT_MAX = 500

/**
 * Deterministic long-transcript fixture for the #92 performance measurements
 * and windowing E2E: alternating user/assistant messages reusing the `rich:`
 * Markdown shapes (headings, list, table, code, math, and an occasional
 * mermaid diagram). All messages are complete and carry stable ids under
 * `prefix`.
 */
export function longTranscriptMessages(
  sessionID: string,
  count: number,
  start: number,
  prefix: string,
): Message[] {
  const messages: Message[] = []
  const bounded = Math.min(Math.max(0, Math.trunc(count)), LONG_TRANSCRIPT_MAX)
  for (let index = 0; index < bounded; index += 1) {
    const turn = Math.floor(index / 2) + 1
    const user = index % 2 === 0
    const text = user
      ? `Fixture request ${turn}: explain the deterministic rich response.`
      : [
          `## Fixture answer ${turn}`,
          "",
          `This response exercises **bold text**, \`inline code\` and math $e^{i\\pi} + 1 = 0$ for turn ${turn}.`,
          "",
          "- Deterministic list item one",
          "- Deterministic list item two",
          "",
          "| Field | Value |",
          "| --- | --- |",
          `| Turn | ${turn} |`,
          "| Mode | fixture |",
          "",
          "```ts",
          `export function fixtureTurn${turn}(): number {`,
          `  return ${turn}`,
          "}",
          "```",
          ...(turn % 10 === 0
            ? [
                "",
                "```mermaid",
                "flowchart LR",
                `  Request${turn} --> Answer${turn}`,
                `  Answer${turn} --> Next${turn + 1}`,
                "```",
              ]
            : []),
        ].join("\n")
    messages.push({
      id: `${prefix}_${index}`,
      sessionID,
      role: user ? "user" : "assistant",
      parts: [{ type: "text", id: `${prefix}_part_${index}`, text }],
      created: start + index,
      status: "complete",
    })
  }
  return messages
}
