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
 * One editable markdown document chat (#96 slices 3 and 4), under the same
 * opt-in flag: each chat owns its own lineage so the serial editor E2E and the
 * revision-loop E2E never share a head. The Playwright stack stores the
 * matching source bytes and one lineage record, so the side panel opens a real
 * head instead of a dangling part.
 */
function documentSession(options: {
  workspace: string
  created: number
  sessionID: string
  title: string
  messageID: string
  documentID: string
  versionID: string
  artifactID: string
  kind?: "html-email" | "markdown" | "text"
  mime?: string
}): SessionState {
  const kind = options.kind ?? "markdown"
  const mime = options.mime ?? "text/markdown; charset=utf-8"
  const info: SessionInfo = {
    id: options.sessionID,
    title: options.title,
    directory: options.workspace,
    created: options.created,
    updated: options.created + 1,
    pinned: false,
    archived: false,
    paused: false,
  }
  const part: ArtifactPart = {
    type: "artifact",
    id: `artifact-${options.versionID}`,
    artifactID: options.artifactID,
    title: options.title,
    mime,
    document: {
      documentID: options.documentID,
      versionID: options.versionID,
      version: 1,
      kind,
    },
  }
  const suffix = info.id.replace(/^ses_/, "")
  return {
    info,
    messages: [
      message(`msg_${suffix}_user`, info.id, "user", "Draft the notes.", options.created),
      {
        id: options.messageID,
        sessionID: info.id,
        role: "assistant",
        parts: [
          { type: "text", id: `part_${suffix}_note`, text: "Here is the draft." },
          part,
        ],
        created: options.created + 1,
        status: "complete",
      },
    ],
  }
}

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
  return documentSession({
    workspace,
    created,
    sessionID: FAKE_EDITOR_SESSION_ID,
    title: FAKE_EDITOR_TITLE,
    messageID: FAKE_EDITOR_MESSAGE_ID,
    documentID: FAKE_EDITOR_DOCUMENT_ID,
    versionID: FAKE_EDITOR_VERSION_ID,
    artifactID: FAKE_EDITOR_ARTIFACT_ID,
  })
}

/**
 * The slice-4 revision-loop chat: same shape, separate ids. The editor spec
 * mutates its lineage serially (conflict, save-on-top, restore), so the
 * revision spec must never see that head.
 */
export const FAKE_REVISION_SESSION_ID = "ses_document_revision"
export const FAKE_REVISION_MESSAGE_ID = "msg_document_revision_assistant"
export const FAKE_REVISION_DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174020"
export const FAKE_REVISION_VERSION_ID = "123e4567-e89b-12d3-a456-426614174021"
export const FAKE_REVISION_TITLE = "Revision loop fixture"
export const FAKE_REVISION_MARKDOWN = "# Revision loop fixture\n\nFirst paragraph.\n"
export const FAKE_REVISION_ARTIFACT_ID = createHash("sha256")
  .update(FAKE_REVISION_MARKDOWN)
  .digest("hex")

export function fakeDocumentRevisionSession(workspace: string, created: number): SessionState {
  return documentSession({
    workspace,
    created,
    sessionID: FAKE_REVISION_SESSION_ID,
    title: FAKE_REVISION_TITLE,
    messageID: FAKE_REVISION_MESSAGE_ID,
    documentID: FAKE_REVISION_DOCUMENT_ID,
    versionID: FAKE_REVISION_VERSION_ID,
    artifactID: FAKE_REVISION_ARTIFACT_ID,
  })
}

/** The slice-5 html-email chat: its own lineage, edited by the email spec. */
export const FAKE_EMAIL_SESSION_ID = "ses_document_email"
export const FAKE_EMAIL_MESSAGE_ID = "msg_document_email_assistant"
export const FAKE_EMAIL_DOCUMENT_ID = "123e4567-e89b-12d3-a456-426614174030"
export const FAKE_EMAIL_VERSION_ID = "123e4567-e89b-12d3-a456-426614174031"
export const FAKE_EMAIL_TITLE = "Weekly update"
export const FAKE_EMAIL_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Weekly update</title>
<style>h1 { color: #1f2937 } p { margin: 0 0 8px }</style>
</head>
<body style="font-family: sans-serif">
<h1>Weekly update</h1>
<p>First paragraph.</p>
<p>Second paragraph.</p>
</body>
</html>
`
export const FAKE_EMAIL_ARTIFACT_ID = createHash("sha256")
  .update(FAKE_EMAIL_HTML)
  .digest("hex")

export function fakeDocumentEmailSession(workspace: string, created: number): SessionState {
  return documentSession({
    workspace,
    created,
    sessionID: FAKE_EMAIL_SESSION_ID,
    title: FAKE_EMAIL_TITLE,
    messageID: FAKE_EMAIL_MESSAGE_ID,
    documentID: FAKE_EMAIL_DOCUMENT_ID,
    versionID: FAKE_EMAIL_VERSION_ID,
    artifactID: FAKE_EMAIL_ARTIFACT_ID,
    kind: "html-email",
    mime: "text/html; charset=utf-8",
  })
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
    store.seed(fakeDocumentRevisionSession(workspace, created + 4))
    store.seed(fakeDocumentEmailSession(workspace, created + 6))
  }
  for (const id of options.seedSessionIDs ?? []) {
    const info = { id, title: id, directory: workspace, created, updated: created,
      pinned: false, archived: false, paused: false }
    store.seed({ info, messages: [] })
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
