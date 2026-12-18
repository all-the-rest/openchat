import { createHash } from "node:crypto"
import type { ArtifactPart, Message, SessionInfo } from "@openchat/contracts"
import type { FakeBackendOptions, SessionState } from "./fake-state"
import type { FakeSessionStore } from "./fake-sessions"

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


/**
 * One deterministic document-part fixture (#96 slice 2), seeded only when the
 * caller asks for it: the Playwright stack also seeds the same bytes under
 * `FAKE_DOCUMENT_ARTIFACT_ID` and one lineage record, so the part loads on a
 * fresh chat. A dev or screenshot fake server leaves this chat out.
 */
export const FAKE_DOCUMENT_SESSION_ID = "ses_document_parts"
export const FAKE_DOCUMENT_MESSAGE_ID = "msg_document_parts_assistant"
export const FAKE_DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174000"
export const FAKE_DOCUMENT_VERSION_ID = "123e4567-e89b-12d3-a456-426614174001"
export const FAKE_DOCUMENT_TITLE = "Document part fixture"
export const FAKE_DOCUMENT_HTML =
  "<!doctype html><html><head><title>Document part fixture</title></head>" +
  "<body><h1>Document part fixture</h1></body></html>"
export const FAKE_DOCUMENT_ARTIFACT_ID = createHash("sha256")
  .update(FAKE_DOCUMENT_HTML)
  .digest("hex")

export function fakeDocumentPartSession(workspace: string, created: number): SessionState {
  const info: SessionInfo = {
    id: FAKE_DOCUMENT_SESSION_ID,
    title: FAKE_DOCUMENT_TITLE,
    directory: workspace,
    created,
    updated: created + 1,
    pinned: false,
    archived: false,
    paused: false,
  }
  const part: ArtifactPart = {
    type: "artifact",
    id: `artifact-${FAKE_DOCUMENT_VERSION_ID}`,
    artifactID: FAKE_DOCUMENT_ARTIFACT_ID,
    title: FAKE_DOCUMENT_TITLE,
    mime: "text/html; charset=utf-8",
    document: {
      documentID: FAKE_DOCUMENT_ID,
      versionID: FAKE_DOCUMENT_VERSION_ID,
      version: 1,
      kind: "html-email",
    },
  }
  return {
    info,
    messages: [
      message("msg_document_parts_user", info.id, "user", "Write the mail.", created),
      {
        id: FAKE_DOCUMENT_MESSAGE_ID,
        sessionID: info.id,
        role: "assistant",
        parts: [
          { type: "text", id: "part_document_note", text: "Done." },
          part,
        ],
        created: created + 1,
        status: "complete",
      },
    ],
  }
}

/**
 * One editable markdown document (#96 slice 3), under the same opt-in flag: a
 * separate chat keeps the slice-2 html-email part untouched. The Playwright
 * stack stores the matching source bytes and one lineage record, so the side
 * panel opens a real head instead of a dangling part.
 */
export const FAKE_EDITOR_SESSION_ID = "ses_document_editor"
export const FAKE_EDITOR_MESSAGE_ID = "msg_document_editor_assistant"
export const FAKE_EDITOR_DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174010"
export const FAKE_EDITOR_VERSION_ID = "123e4567-e89b-12d3-a456-426614174011"
export const FAKE_EDITOR_TITLE = "Editable document fixture"
export const FAKE_EDITOR_MARKDOWN = "# Editable document fixture\n\nFirst paragraph.\n"
export const FAKE_EDITOR_ARTIFACT_ID = createHash("sha256")
  .update(FAKE_EDITOR_MARKDOWN)
  .digest("hex")

export function fakeDocumentEditorSession(workspace: string, created: number): SessionState {
  const info: SessionInfo = {
    id: FAKE_EDITOR_SESSION_ID,
    title: FAKE_EDITOR_TITLE,
    directory: workspace,
    created,
    updated: created + 1,
    pinned: false,
    archived: false,
    paused: false,
  }
  const part: ArtifactPart = {
    type: "artifact",
    id: `artifact-${FAKE_EDITOR_VERSION_ID}`,
    artifactID: FAKE_EDITOR_ARTIFACT_ID,
    title: FAKE_EDITOR_TITLE,
    mime: "text/markdown; charset=utf-8",
    document: {
      documentID: FAKE_EDITOR_DOCUMENT_ID,
      versionID: FAKE_EDITOR_VERSION_ID,
      version: 1,
      kind: "markdown",
    },
  }
  return {
    info,
    messages: [
      message("msg_document_editor_user", info.id, "user", "Draft the notes.", created),
      {
        id: FAKE_EDITOR_MESSAGE_ID,
        sessionID: info.id,
        role: "assistant",
        parts: [
          { type: "text", id: "part_document_editor_note", text: "Here is the draft." },
          part,
        ],
        created: created + 1,
        status: "complete",
      },
    ],
  }
}

/** The fake's optional demo chats, kept here so `fake.ts` fits its budget. */
export function seedFakeChats(
  store: FakeSessionStore,
  options: FakeBackendOptions,
  workspace: string,
  created: number,
): void {
  if (options.seedSubagents) {
    for (const session of subagentSeedSessions(workspace, created)) store.seed(session)
  }
  if (options.seedDocumentParts) {
    store.seed(fakeDocumentPartSession(workspace, created))
    store.seed(fakeDocumentEditorSession(workspace, created + 2))
  }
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
