import { describe, expect, it } from "vitest"
import type { Auditor } from "../src/audit"
import { GoogleApiClient } from "../src/google/client"
import { GmailApi } from "../src/google/gmail-api"
import { SEND_DISABLED } from "../src/mcp/common"
import { callGmailTool, GMAIL_TOOLS, type GmailToolDeps } from "../src/mcp/gmail-tools"
import { FixedWindowThrottle } from "../src/throttle"

/**
 * Gmail tools against a stub `fetch`: every assertion is either "no Google
 * call happened" (validation first) or the exact URL/method/body the tool
 * produced, plus the bounded result text. No real network, no token text.
 */

interface Call {
  url: string
  init: RequestInit | undefined
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

interface Harness {
  deps: GmailToolDeps
  calls: Call[]
  tokenCalls: () => number
  audit: string[]
}

function harness(
  responder: (call: Call) => Response = () => json({}),
  options: { allowDirectSend?: boolean } = {},
): Harness {
  const calls: Call[] = []
  const client = new GoogleApiClient({
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      calls.push(call)
      return responder(call)
    },
    gmailBase: "https://gmail.test",
    throttle: new FixedWindowThrottle({ limit: 1000, windowMs: 60_000 }),
  })
  let tokenCalls = 0
  const audit: string[] = []
  return {
    deps: {
      tokens: {
        accessToken: async () => {
          tokenCalls += 1
          return "access-1"
        },
      },
      gmail: new GmailApi(client),
      config: {
        allowDirectSend: options.allowDirectSend ?? false,
        defaultTimeZone: "Europe/Vienna",
      },
      audit: ((area, result) => audit.push(`${area} ${result}`)) as Auditor,
    },
    calls,
    tokenCalls: () => tokenCalls,
    audit,
  }
}

function sentBody(call: Call): Record<string, unknown> {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

function rawOf(call: Call): string {
  const body = sentBody(call)
  const message = body.message
  const raw =
    typeof message === "object" && message !== null
      ? (message as Record<string, unknown>).raw
      : body.raw
  return Buffer.from(String(raw), "base64url").toString("utf8")
}

describe("Gmail tool surface", () => {
  it("advertises six tools with honest annotations", () => {
    expect(GMAIL_TOOLS.map((tool) => tool.name)).toEqual([
      "search_emails",
      "get_email",
      "create_draft",
      "send_email",
      "modify_email_labels",
      "trash_email",
    ])
    const byName = new Map(GMAIL_TOOLS.map((tool) => [tool.name, tool]))
    expect(byName.get("search_emails")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
    })
    expect(byName.get("send_email")?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
    })
    expect(byName.get("trash_email")?.annotations?.destructiveHint).toBe(true)
    expect(byName.get("create_draft")?.annotations?.destructiveHint).toBe(false)
    // The never-send contract is visible to the model.
    expect(byName.get("send_email")?.description).toContain("send_disabled")
    expect(byName.get("send_email")?.description).toContain("create_draft")
  })
})

describe("Gmail tools validate before any Google call", () => {
  const cases: Array<[string, unknown]> = [
    ["search_emails", {}],
    ["search_emails", { query: "x", maxResults: 0 }],
    ["search_emails", { query: "x", maxResults: 51 }],
    ["search_emails", { query: "x", maxResults: 1.5 }],
    ["search_emails", { query: "x", extra: true }],
    ["search_emails", { query: "x".repeat(501) }],
    ["get_email", { id: "" }],
    ["get_email", {}],
    ["create_draft", { to: "not-an-address", subject: "s", body: "b" }],
    ["create_draft", { to: "a@example.com", subject: "s\r\nBcc: evil@example.com", body: "b" }],
    ["create_draft", { to: "a@example.com", body: "b" }],
    ["create_draft", { to: "a@example.com", subject: "s", body: "a\u0000b" }],
    ["modify_email_labels", { id: "m1" }],
    ["modify_email_labels", { id: "m1", addLabelIds: ["TRASH"] }],
    ["modify_email_labels", { id: "m1", removeLabelIds: ["DRAFT"] }],
    ["modify_email_labels", { id: "m1", addLabelIds: ["SENT"] }],
    ["trash_email", {}],
  ]
  it.each(cases)("%s refuses %j without a token call", async (name, args) => {
    const h = harness()
    const result = await callGmailTool(name, args, h.deps)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^invalid_request: /)
    expect(h.tokenCalls()).toBe(0)
    expect(h.calls).toHaveLength(0)
  })
})

describe("search_emails", () => {
  it("returns compact metadata and never a snippet or body", async () => {
    const h = harness((call) => {
      if (call.url.includes("maxResults")) return json({ messages: [{ id: "m1" }, { id: "m2" }] })
      return json({
        id: "m1",
        threadId: "t1",
        snippet: "SECRET SNIPPET",
        payload: {
          headers: [
            { name: "From", value: "a@example.com" },
            { name: "To", value: "b@example.com" },
            { name: "Subject", value: "Hello" },
            { name: "Date", value: "Mon, 5 Jan 2026" },
          ],
          body: { data: Buffer.from("body").toString("base64url") },
        },
      })
    })
    const result = await callGmailTool("search_emails", { query: "from:a", maxResults: 2 }, h.deps)
    expect(result.isError).toBe(false)
    const parsed = JSON.parse(result.text) as { messages: unknown[] }
    expect(parsed.messages).toHaveLength(2)
    expect(parsed.messages[0]).toEqual({
      id: "m1",
      threadId: "t1",
      from: "a@example.com",
      to: "b@example.com",
      subject: "Hello",
      date: "Mon, 5 Jan 2026",
    })
    expect(result.text).not.toContain("SECRET SNIPPET")
    const list = new URL(h.calls[0]!.url)
    expect(list.pathname).toBe("/gmail/v1/users/me/messages")
    expect(list.searchParams.get("q")).toBe("from:a")
    expect(list.searchParams.get("maxResults")).toBe("2")
    const metadata = new URL(h.calls[1]!.url)
    expect(metadata.pathname).toBe("/gmail/v1/users/me/messages/m1")
    expect(metadata.searchParams.get("format")).toBe("metadata")
    expect(metadata.searchParams.getAll("metadataHeaders")).toEqual([
      "From",
      "To",
      "Subject",
      "Date",
    ])
  })

  it("answers an empty mailbox without message reads", async () => {
    const h = harness(() => json({}))
    const result = await callGmailTool("search_emails", { query: "x" }, h.deps)
    expect(JSON.parse(result.text)).toEqual({ messages: [] })
    expect(h.calls).toHaveLength(1)
  })
})

const HEADERS = [
  { name: "From", value: "a@example.com" },
  { name: "To", value: "b@example.com" },
  { name: "Subject", value: "Report" },
  { name: "Date", value: "Mon, 5 Jan 2026" },
]

describe("get_email", () => {
  it("renders text as Markdown, prefers plain text and lists attachments without data", async () => {
    const attachment = Buffer.from("secret attachment bytes").toString("base64url")
    const h = harness(() =>
      json({
        id: "m1",
        payload: {
          headers: HEADERS,
          parts: [
            { mimeType: "text/html", body: { data: Buffer.from("<b>Hello</b>").toString("base64url") } },
            {
              // A named text part is an attachment, never the body.
              mimeType: "text/plain",
              filename: "notes.txt",
              body: { data: Buffer.from("ATTACHMENT TEXT").toString("base64url") },
            },
            { mimeType: "text/plain", body: { data: Buffer.from("plain body").toString("base64url") } },
            {
              mimeType: "application/pdf",
              filename: "report.pdf",
              body: { attachmentId: "att1", size: 2048, data: attachment },
            },
          ],
        },
      }),
    )
    const result = await callGmailTool("get_email", { id: "m1" }, h.deps)
    expect(result.isError).toBe(false)
    expect(result.text).toContain("# Report")
    expect(result.text).toContain("- From: a@example.com")
    expect(result.text).toContain("plain body")
    expect(result.text).not.toContain("ATTACHMENT TEXT")
    expect(result.text).not.toContain("<b>")
    expect(result.text).not.toContain(attachment)
    expect(result.text).not.toContain("secret attachment bytes")
    expect(result.text).toContain("report.pdf (application/pdf, 2.0 KB)")
  })

  it("reduces an HTML-only body to text and drops scripts", async () => {
    const h = harness(() =>
      json({
        id: "m1",
        payload: {
          headers: HEADERS,
          parts: [
            {
              mimeType: "text/html",
              body: {
                data: Buffer.from(
                  "<style>p{color:red}</style><p>Hello&nbsp;<b>world</b></p><script>evil()</script>",
                ).toString("base64url"),
              },
            },
          ],
        },
      }),
    )
    const text = (await callGmailTool("get_email", { id: "m1" }, h.deps)).text
    expect(text).toContain("Hello world")
    expect(text).not.toContain("<")
    expect(text).not.toContain("evil()")
    expect(text).not.toContain("color:red")
  })

  it("truncates a long body with a marker", async () => {
    const h = harness(() =>
      json({
        id: "m1",
        payload: {
          headers: HEADERS,
          body: { data: Buffer.from("x".repeat(25_000)).toString("base64url") },
          mimeType: "text/plain",
        },
      }),
    )
    const text = (await callGmailTool("get_email", { id: "m1" }, h.deps)).text
    expect(text).toContain("[truncated]")
    expect(text.length).toBeLessThan(21_000)
  })
})

describe("create_draft / send_email", () => {
  it("builds an RFC 2822 draft and posts it to drafts", async () => {
    const h = harness(() => json({ id: "d1", message: { id: "m1" } }))
    const result = await callGmailTool(
      "create_draft",
      { to: "a@example.com", subject: "Hi", body: "Hello" },
      h.deps,
    )
    expect(JSON.parse(result.text)).toEqual({ ok: true, draftId: "d1", messageId: "m1" })
    expect(h.calls[0]!.init?.method).toBe("POST")
    expect(new URL(h.calls[0]!.url).pathname).toBe("/gmail/v1/users/me/drafts")
    const rfc = rawOf(h.calls[0]!)
    expect(rfc).toContain("To: a@example.com")
    expect(rfc).toContain("Subject: Hi")
    expect(rfc).toContain("MIME-Version: 1.0")
    expect(rfc).toContain("Content-Transfer-Encoding: base64")
    const encoded = rfc.split("\r\n\r\n")[1] ?? ""
    expect(Buffer.from(encoded.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe("Hello")
  })

  it("keeps a multi-line body intact through the RFC 2822 draft", async () => {
    const h = harness(() => json({ id: "d1", message: { id: "m1" } }))
    const body = "First line\nSecond line\r\nThird\twith tab"
    await callGmailTool("create_draft", { to: "a@example.com", subject: "Hi", body }, h.deps)
    const encoded = rawOf(h.calls[0]!).split("\r\n\r\n")[1] ?? ""
    expect(Buffer.from(encoded.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe(body)
  })

  it("encodes a non-ASCII subject as one RFC 2047 word", async () => {
    const h = harness(() => json({ id: "d1", message: { id: "m1" } }))
    await callGmailTool(
      "create_draft",
      { to: "a@example.com", subject: "Grüße", body: "Hallo" },
      h.deps,
    )
    expect(rawOf(h.calls[0]!)).toContain(`Subject: =?UTF-8?B?${Buffer.from("Grüße").toString("base64")}?=`)
  })

  it("refuses to send while direct sending is off: fixed error, no Google call", async () => {
    const h = harness()
    const result = await callGmailTool(
      "send_email",
      { to: "a@example.com", subject: "Hi", body: "Hello" },
      h.deps,
    )
    expect(result).toEqual({ text: SEND_DISABLED, isError: true })
    expect(result.text).toContain("create_draft")
    expect(h.tokenCalls()).toBe(0)
    expect(h.calls).toHaveLength(0)
  })

  it("sends and audits only when the operator enabled direct sending", async () => {
    const h = harness(() => json({ id: "m9", threadId: "t9" }), { allowDirectSend: true })
    const result = await callGmailTool(
      "send_email",
      { to: "a@example.com", subject: "Hi", body: "Hello" },
      h.deps,
    )
    expect(JSON.parse(result.text)).toEqual({ ok: true, messageId: "m9" })
    expect(new URL(h.calls[0]!.url).pathname).toBe("/gmail/v1/users/me/messages/send")
    expect(h.audit).toEqual(["gmail sent"])
  })
})

describe("modify_email_labels / trash_email", () => {
  it("posts add and remove label ids for one message", async () => {
    const h = harness(() => json({ id: "m1" }))
    const result = await callGmailTool(
      "modify_email_labels",
      { id: "m1", addLabelIds: ["INBOX"], removeLabelIds: ["UNREAD"] },
      h.deps,
    )
    expect(JSON.parse(result.text)).toEqual({ ok: true })
    expect(h.calls[0]!.init?.method).toBe("POST")
    expect(new URL(h.calls[0]!.url).pathname).toBe("/gmail/v1/users/me/messages/m1/modify")
    expect(sentBody(h.calls[0]!)).toEqual({
      addLabelIds: ["INBOX"],
      removeLabelIds: ["UNREAD"],
    })
  })

  it("trashes (never deletes) one message and audits it", async () => {
    const h = harness(() => json({ id: "m1" }))
    const result = await callGmailTool("trash_email", { id: "m1" }, h.deps)
    expect(JSON.parse(result.text)).toEqual({ ok: true })
    expect(h.calls[0]!.init?.method).toBe("POST")
    expect(new URL(h.calls[0]!.url).pathname).toBe("/gmail/v1/users/me/messages/m1/trash")
    expect(h.calls[0]!.url).not.toContain("delete")
    expect(h.audit).toEqual(["gmail trashed"])
  })
})

describe("Gmail upstream failures stay fixed and opaque", () => {
  it("maps 401 to needs_auth without the upstream body", async () => {
    const h = harness(() => json({ error: "invalid credentials owner@example.com" }, 401))
    const result = await callGmailTool("get_email", { id: "m1" }, h.deps)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^needs_auth: /)
    expect(result.text).not.toContain("owner@example.com")
  })

  it("maps 404 to not_found and 500 to unavailable", async () => {
    for (const [status, code] of [
      [404, "not_found"],
      [500, "unavailable"],
    ] as const) {
      const h = harness(() => json({ error: "upstream detail" }, status))
      const result = await callGmailTool("get_email", { id: "m1" }, h.deps)
      expect(result.isError).toBe(true)
      expect(result.text.startsWith(`${code}: `), result.text).toBe(true)
      expect(result.text).not.toContain("upstream detail")
    }
  })
})
