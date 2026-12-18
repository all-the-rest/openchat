import { GOOGLE_MESSAGES, GoogleError } from "../errors"
import type { GoogleApiClient } from "./client"
import { readArray, readHeader, readNumber, readRecord, readString } from "./json"

/**
 * Gmail REST surface used by the mail tools (#106, slice B): message search and
 * metadata, one full message, draft creation, (gated) send, label changes and
 * trash. Raw `fetch` through `GoogleApiClient`, injected in tests.
 *
 * Upstream bodies are parsed into bounded shapes: header values are capped and
 * flattened to one line, bodies are decoded and capped, attachments keep only
 * name/type/size. The base64 body data of any part is never returned.
 */

export interface GmailMessageSummary {
  id: string
  threadId: string | null
  from: string | null
  to: string | null
  subject: string | null
  date: string | null
}

export interface GmailAttachment {
  filename: string
  mimeType: string
  size: number
}

export interface GmailMessageDetail {
  id: string
  threadId: string | null
  from: string | null
  to: string | null
  cc: string | null
  subject: string | null
  date: string | null
  text: string | null
  html: string | null
  attachments: GmailAttachment[]
}

export interface GmailDraftResult {
  draftId: string
  messageId: string | null
}

export interface GmailSendResult {
  messageId: string | null
  threadId: string | null
}

const MAX_ID = 1024
/** Decoded characters kept per body; anything longer is truncated by the tool. */
export const MAX_BODY_CHARS = 200_000
const MAX_ATTACHMENTS = 50
const MAX_PARTS = 500
const MAX_DEPTH = 20
const METADATA_HEADERS = ["From", "To", "Subject", "Date"] as const

interface MessagePart {
  mimeType: string | null
  filename: string | null
  data: string | null
  size: number | null
  headers: Array<{ name: string; value: string }>
  parts: MessagePart[]
}

const EMPTY_PART: MessagePart = {
  mimeType: null,
  filename: null,
  data: null,
  size: null,
  headers: [],
  parts: [],
}

function parsePart(value: unknown, depth = 0): MessagePart | null {
  if (depth > MAX_DEPTH) return null
  const record = readRecord(value)
  if (!record) return null
  const body = readRecord(record.body)
  const headers = readArray(record.headers, MAX_PARTS).flatMap((header) => {
    const entry = readRecord(header)
    const name = readString(entry?.name, 256)
    const value = readHeader(entry?.value)
    return name === null || value === null ? [] : [{ name: name.toLowerCase(), value }]
  })
  return {
    mimeType: readString(record.mimeType, 255),
    filename: readString(record.filename, 255),
    data: typeof body?.data === "string" ? body.data : null,
    size: readNumber(body?.size),
    headers,
    parts: readArray(record.parts, MAX_PARTS).flatMap((part) => {
      const parsed = parsePart(part, depth + 1)
      return parsed === null ? [] : [parsed]
    }),
  }
}

function walk(part: MessagePart, visit: (part: MessagePart) => void): void {
  visit(part)
  for (const child of part.parts) walk(child, visit)
}

function decode(data: string): string {
  return Buffer.from(data, "base64url").toString("utf8")
}

function headerMap(part: MessagePart): Map<string, string> {
  const map = new Map<string, string>()
  for (const header of part.headers) {
    if (!map.has(header.name)) map.set(header.name, header.value)
  }
  return map
}

function bodyTexts(payload: MessagePart): { text: string | null; html: string | null } {
  const plain: string[] = []
  const rich: string[] = []
  walk(payload, (part) => {
    // A named part is an attachment, even when it is text/*: its content is
    // never the body. Attachments stay name/type/size only.
    if (part.data === null || part.filename !== null) return
    if (part.mimeType === "text/plain") plain.push(decode(part.data))
    if (part.mimeType === "text/html") rich.push(decode(part.data))
  })
  const text = plain[0]
  const html = rich[0]
  return {
    text: text === undefined ? null : text.slice(0, MAX_BODY_CHARS),
    html: html === undefined ? null : html.slice(0, MAX_BODY_CHARS),
  }
}

function attachmentsOf(payload: MessagePart): GmailAttachment[] {
  const found: GmailAttachment[] = []
  walk(payload, (part) => {
    if (found.length >= MAX_ATTACHMENTS || part.filename === null) return
    found.push({
      filename: part.filename,
      mimeType: part.mimeType ?? "application/octet-stream",
      size: part.size ?? 0,
    })
  })
  return found
}

function unavailable(): GoogleError {
  return new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
}

export class GmailApi {
  private readonly client: GoogleApiClient

  constructor(client: GoogleApiClient) {
    this.client = client
  }

  private messageUrl(id: string): string {
    return this.client.gmailUrl(`/gmail/v1/users/me/messages/${encodeURIComponent(id)}`)
  }

  /** Search ids, then one bounded metadata read per message (no body). */
  async listMessages(
    accessToken: string,
    input: { query: string; maxResults: number },
  ): Promise<GmailMessageSummary[]> {
    const url = new URL(this.client.gmailUrl("/gmail/v1/users/me/messages"))
    url.searchParams.set("q", input.query)
    url.searchParams.set("maxResults", String(input.maxResults))
    const listed = readRecord(await this.client.requestJson(url.toString(), accessToken))
    const ids = readArray(listed?.messages, input.maxResults).flatMap((entry) => {
      const id = readString(readRecord(entry)?.id, MAX_ID)
      return id === null ? [] : [id]
    })
    const summaries: GmailMessageSummary[] = []
    for (const id of ids) {
      const metadata = new URL(this.messageUrl(id))
      metadata.searchParams.set("format", "metadata")
      for (const header of METADATA_HEADERS) metadata.searchParams.append("metadataHeaders", header)
      summaries.push(
        this.summary(id, readRecord(await this.client.requestJson(metadata.toString(), accessToken))),
      )
    }
    return summaries
  }

  private summary(id: string, record: Record<string, unknown> | null): GmailMessageSummary {
    const headers = headerMap(parsePart(record?.payload) ?? EMPTY_PART)
    return {
      id: readString(record?.id, MAX_ID) ?? id,
      threadId: readString(record?.threadId, MAX_ID),
      from: headers.get("from") ?? null,
      to: headers.get("to") ?? null,
      subject: headers.get("subject") ?? null,
      date: headers.get("date") ?? null,
    }
  }

  /** One full message, decoded and bounded; never returns part body data. */
  async getMessage(accessToken: string, id: string): Promise<GmailMessageDetail> {
    const url = new URL(this.messageUrl(id))
    url.searchParams.set("format", "full")
    const record = readRecord(await this.client.requestJson(url.toString(), accessToken))
    const payload = parsePart(record?.payload) ?? EMPTY_PART
    const headers = headerMap(payload)
    const body = bodyTexts(payload)
    return {
      id: readString(record?.id, MAX_ID) ?? id,
      threadId: readString(record?.threadId, MAX_ID),
      from: headers.get("from") ?? null,
      to: headers.get("to") ?? null,
      cc: headers.get("cc") ?? null,
      subject: headers.get("subject") ?? null,
      date: headers.get("date") ?? null,
      text: body.text,
      html: body.html,
      attachments: attachmentsOf(payload),
    }
  }

  async createDraft(accessToken: string, raw: string): Promise<GmailDraftResult> {
    const record = readRecord(
      await this.client.requestJson(this.client.gmailUrl("/gmail/v1/users/me/drafts"), accessToken, {
        method: "POST",
        body: { message: { raw } },
      }),
    )
    const draftId = readString(record?.id, MAX_ID)
    if (draftId === null) throw unavailable()
    return { draftId, messageId: readString(readRecord(record?.message)?.id, MAX_ID) }
  }

  async sendMessage(accessToken: string, raw: string): Promise<GmailSendResult> {
    const record = readRecord(
      await this.client.requestJson(
        this.client.gmailUrl("/gmail/v1/users/me/messages/send"),
        accessToken,
        { method: "POST", body: { raw } },
      ),
    )
    return {
      messageId: readString(record?.id, MAX_ID),
      threadId: readString(record?.threadId, MAX_ID),
    }
  }

  async modifyLabels(
    accessToken: string,
    id: string,
    addLabelIds: readonly string[],
    removeLabelIds: readonly string[],
  ): Promise<void> {
    await this.client.requestJson(`${this.messageUrl(id)}/modify`, accessToken, {
      method: "POST",
      body: { addLabelIds: [...addLabelIds], removeLabelIds: [...removeLabelIds] },
    })
  }

  /** Gmail's trash only; the permanent-delete endpoint is never exposed. */
  async trashMessage(accessToken: string, id: string): Promise<void> {
    await this.client.requestJson(`${this.messageUrl(id)}/trash`, accessToken, { method: "POST" })
  }
}
