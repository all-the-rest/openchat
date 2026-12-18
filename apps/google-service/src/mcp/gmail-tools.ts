import type { Auditor } from "../audit"
import type { GmailApi, GmailMessageDetail } from "../google/gmail-api"
import {
  rejectUnknownKeys,
  argsRecord,
  emailHeader,
  optionalInteger,
  optionalStringArray,
  requireString,
  requireText,
} from "./args"
import {
  SEND_DISABLED,
  invalid,
  toolError,
  type GoogleToolConfig,
  type ToolCallResult,
  type ToolDefinition,
  type TokenAccess,
} from "./common"

/**
 * Gmail tools (#106, slice B). Every tool validates its arguments completely
 * before it asks for a token, so a bad call never reaches Google. Results are
 * compact JSON or Markdown; no tool ever returns a token, an upstream error
 * body or attachment bytes.
 *
 * `send_email` is direct-send gated: with `GMAIL_ALLOW_DIRECT_SEND` off (the
 * default) it answers one fixed `send_disabled` error that points at
 * `create_draft`, and performs no Google call. The MCP annotations mark send
 * and trash destructive; any approval gate lives in the host, never here.
 */

export interface GmailToolDeps {
  tokens: TokenAccess
  gmail: GmailApi
  config: GoogleToolConfig
  audit?: Auditor
}

const ID_SCHEMA = { type: "string", minLength: 1, maxLength: 1024 } as const
const MAIL_FIELDS = {
  to: { type: "string", minLength: 3, maxLength: 2000 },
  cc: { type: "string", maxLength: 2000 },
  bcc: { type: "string", maxLength: 2000 },
  subject: { type: "string", maxLength: 500 },
  body: { type: "string", maxLength: 100000 },
} as const

const READ_ONLY = { readOnlyHint: true, destructiveHint: false } as const
const WRITE = { readOnlyHint: false, destructiveHint: false } as const
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true } as const

export const GMAIL_TOOLS: readonly ToolDefinition[] = [
  {
    name: "search_emails",
    title: "Search emails",
    description:
      "Search the owner's Gmail with Gmail query syntax. Returns compact metadata only (id, threadId, from, to, subject, date) for at most 50 messages, never bodies; use get_email for one message.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 500 },
        maxResults: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_email",
    title: "Read one email",
    description:
      "Return one email as Markdown: headers, the text body (HTML reduced to text) truncated at 20000 characters, and attachments by name/type/size only. Attachment contents are never returned.",
    inputSchema: {
      type: "object",
      properties: { id: ID_SCHEMA },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "create_draft",
    title: "Create a mail draft",
    description:
      "Create a Gmail draft from a plain-text message (RFC 2822). Nothing is sent; the owner reviews and sends the draft.",
    inputSchema: {
      type: "object",
      properties: MAIL_FIELDS,
      required: ["to", "subject", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "send_email",
    title: "Send an email",
    description:
      "Send an email immediately when this deployment allows direct sending. Direct sending is off by default: the call is then refused with send_disabled and no mail is sent - use create_draft instead. Any approval happens in the host, not in this tool.",
    inputSchema: {
      type: "object",
      properties: MAIL_FIELDS,
      required: ["to", "subject", "body"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
  {
    name: "modify_email_labels",
    title: "Modify email labels",
    description:
      "Add and/or remove labels on one message. TRASH, DRAFT and SENT are refused; use trash_email to move a message to the trash.",
    inputSchema: {
      type: "object",
      properties: {
        id: ID_SCHEMA,
        addLabelIds: { type: "array", items: { type: "string" }, maxItems: 20 },
        removeLabelIds: { type: "array", items: { type: "string" }, maxItems: 20 },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "trash_email",
    title: "Trash an email",
    description:
      "Move one message to the trash. Permanent deletion is not available; the owner can empty the trash in Gmail.",
    inputSchema: {
      type: "object",
      properties: { id: ID_SCHEMA },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: DESTRUCTIVE,
  },
]

const FORBIDDEN_LABELS = new Set(["TRASH", "DRAFT", "SENT"])
const MAX_EMAIL_TEXT = 20_000
const MAX_HTML_INPUT = 200_000

function oneLine(value: string | null, max = 500): string {
  if (value === null) return ""
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, max).trim()
}

/** Tag-stripping reduction of an HTML body to readable text (no HTML kept). */
export function reduceHtml(html: string): string {
  return html
    .slice(0, MAX_HTML_INPUT)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function truncate(text: string): string {
  return text.length > MAX_EMAIL_TEXT
    ? `${text.slice(0, MAX_EMAIL_TEXT)}\n[truncated]`
    : text
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Markdown rendering: text body preferred, HTML reduced, attachments listed. */
export function formatEmail(message: GmailMessageDetail): string {
  const body = message.text ?? (message.html === null ? "" : reduceHtml(message.html))
  const lines = [
    `# ${oneLine(message.subject) || "(no subject)"}`,
    "",
    `- From: ${oneLine(message.from) || "(unknown)"}`,
    `- To: ${oneLine(message.to) || "(unknown)"}`,
    ...(message.cc === null ? [] : [`- Cc: ${oneLine(message.cc)}`]),
    `- Date: ${oneLine(message.date) || "(unknown)"}`,
    `- Id: ${message.id}`,
    "",
    truncate(body.trim()),
  ]
  if (message.attachments.length > 0) {
    lines.push("", "## Attachments")
    for (const attachment of message.attachments) {
      lines.push(`- ${oneLine(attachment.filename, 200)} (${attachment.mimeType}, ${formatSize(attachment.size)})`)
    }
  }
  return lines.join("\n")
}

function encodeSubject(subject: string): string {
  // Plain ASCII stays readable; anything else is one RFC 2047 encoded word.
  return /^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`
}

function wrapBase64(value: string): string {
  return value.replace(/(.{76})/g, "$1\r\n")
}

/** RFC 2822 plain-text message; header values are already injection-checked. */
export function buildRfc2822(input: {
  to: string
  cc?: string
  bcc?: string
  subject: string
  body: string
}): string {
  const headers = [
    `To: ${input.to}`,
    ...(input.cc === undefined ? [] : [`Cc: ${input.cc}`]),
    ...(input.bcc === undefined ? [] : [`Bcc: ${input.bcc}`]),
    `Subject: ${encodeSubject(input.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ]
  const encoded = wrapBase64(Buffer.from(input.body, "utf8").toString("base64"))
  return `${headers.join("\r\n")}\r\n\r\n${encoded}`
}

interface MailInput {
  to: string
  cc?: string
  bcc?: string
  subject: string
  body: string
}

function readMail(args: Record<string, unknown>): MailInput {
  const to = emailHeader(args, "to", true) ?? invalid("to is required")
  const cc = emailHeader(args, "cc", false)
  const bcc = emailHeader(args, "bcc", false)
  const subject = requireString(args, "subject", 500, 0)
  const body = requireText(args, "body", 100_000, 0)
  return { to, cc, bcc, subject, body }
}

function rawMessage(mail: MailInput): string {
  return Buffer.from(buildRfc2822(mail), "utf8").toString("base64url")
}

function readId(args: Record<string, unknown>): string {
  return requireString(args, "id", 1024)
}

function ok(body: Record<string, unknown>): ToolCallResult {
  return { text: JSON.stringify(body), isError: false }
}

export async function callGmailTool(
  name: string,
  rawArgs: unknown,
  deps: GmailToolDeps,
): Promise<ToolCallResult> {
  try {
    const args = argsRecord(rawArgs)
    switch (name) {
      case "search_emails": {
        rejectUnknownKeys(args, ["query", "maxResults"])
        const query = requireString(args, "query", 500)
        const maxResults = optionalInteger(args, "maxResults", 1, 50, 10)
        const token = await deps.tokens.accessToken()
        const messages = await deps.gmail.listMessages(token, { query, maxResults })
        return ok({ messages })
      }
      case "get_email": {
        rejectUnknownKeys(args, ["id"])
        const id = readId(args)
        const token = await deps.tokens.accessToken()
        return { text: formatEmail(await deps.gmail.getMessage(token, id)), isError: false }
      }
      case "create_draft": {
        rejectUnknownKeys(args, ["to", "cc", "bcc", "subject", "body"])
        const mail = readMail(args)
        const token = await deps.tokens.accessToken()
        const draft = await deps.gmail.createDraft(token, rawMessage(mail))
        return ok({ ok: true, draftId: draft.draftId, messageId: draft.messageId })
      }
      case "send_email": {
        rejectUnknownKeys(args, ["to", "cc", "bcc", "subject", "body"])
        const mail = readMail(args)
        // Direct send off: a fixed refusal, no Google call, no silent draft.
        if (!deps.config.allowDirectSend) return { text: SEND_DISABLED, isError: true }
        const token = await deps.tokens.accessToken()
        const sent = await deps.gmail.sendMessage(token, rawMessage(mail))
        deps.audit?.("gmail", "sent")
        return ok({ ok: true, messageId: sent.messageId })
      }
      case "modify_email_labels": {
        rejectUnknownKeys(args, ["id", "addLabelIds", "removeLabelIds"])
        const id = readId(args)
        const add = optionalStringArray(args, "addLabelIds", 20, 100) ?? []
        const remove = optionalStringArray(args, "removeLabelIds", 20, 100) ?? []
        if (add.length === 0 && remove.length === 0) {
          invalid("addLabelIds or removeLabelIds must be non-empty")
        }
        if ([...add, ...remove].some((label) => FORBIDDEN_LABELS.has(label))) {
          invalid("TRASH, DRAFT and SENT labels cannot be modified")
        }
        const token = await deps.tokens.accessToken()
        await deps.gmail.modifyLabels(token, id, add, remove)
        return ok({ ok: true })
      }
      case "trash_email": {
        rejectUnknownKeys(args, ["id"])
        const id = readId(args)
        const token = await deps.tokens.accessToken()
        await deps.gmail.trashMessage(token, id)
        deps.audit?.("gmail", "trashed")
        return ok({ ok: true })
      }
      default:
        return { text: "internal: unknown gmail tool", isError: true }
    }
  } catch (error) {
    return toolError(error)
  }
}
