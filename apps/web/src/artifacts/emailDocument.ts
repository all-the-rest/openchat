/**
 * The html-email host card's pure half.
 *
 * An email document is a complete static HTML document (see
 * `docs/implementation/61-document-artifacts-email.md`): the subject lives in
 * `<title>`, the message lives in the `<body>` inner HTML, and everything else
 * is the head/style shell the agent wrote. `parseEmailDocument` splits those two
 * editable fields out; `rebuildEmailDocument` puts them back without touching
 * the shell, so the saved bytes are still one validated document.
 *
 * The recipients are deliberately *not* part of a document: they exist only in
 * the panel and only feed the Copy and Open-in-mail-app actions.
 */

const TITLE_OPEN = /<title\b[^>]*>/i
const TITLE_CLOSE = /<\/title\s*>/gi
const HEAD_OPEN = /<head\b[^>]*>/i
const BODY_OPEN = /<body\b[^>]*>/i
const BODY_CLOSE = /<\/body\s*>/gi
const DOCTYPE = /^\s*<!doctype\b/i

/** The two editable fields of an email document. */
export interface EmailFields {
  subject: string
  body: string
}

/** Recipient fields: panel state only, never written into a version. */
export interface EmailRecipients {
  to: string
  cc: string
  bcc: string
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  copy: "\u00a9",
  reg: "\u00ae",
  trade: "\u2122",
  laquo: "\u00ab",
  raquo: "\u00bb",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  euro: "\u20ac",
  pound: "\u00a3",
}

/** A reference is a named entity or a decimal/hex numeric one. */
const ENTITY = /&(?:([a-zA-Z][a-zA-Z0-9]*)|#(\d+)|#x([0-9a-fA-F]+));/g

/**
 * Decodes the named and numeric references we can represent; anything else
 * stays byte-identical so the rebuild cannot mangle it.
 */
export function decodeEmailText(text: string): string {
  return text.replace(ENTITY, (reference, name?: string, dec?: string, hex?: string) => {
    if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? reference
    const code = dec !== undefined ? Number(dec) : parseInt(hex ?? "", 16)
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return reference
    try {
      return String.fromCodePoint(code)
    } catch {
      return reference
    }
  })
}

/**
 * Subject text is markup-free: the title is text, never HTML. A `&` that
 * already starts a reference is left alone, so an unknown entity survives the
 * decode/escape round trip unchanged.
 */
export function escapeEmailText(text: string): string {
  return text
    .replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** The first match at or after `from`; a raw-text element ends at its first close. */
function firstMatch(pattern: RegExp, source: string, from: number): RegExpExecArray | null {
  pattern.lastIndex = from
  return pattern.exec(source)
}

function lastMatch(pattern: RegExp, source: string, from: number): RegExpExecArray | null {
  pattern.lastIndex = from
  let last: RegExpExecArray | null = null
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) last = match
  return last
}

/**
 * Splits a stored email document into the subject and the body inner HTML.
 * `null` when there is no readable `<body>`, so the panel never pretends to
 * edit a document it cannot rebuild.
 */
export function parseEmailDocument(source: string): EmailFields | null {
  const open = BODY_OPEN.exec(source)
  if (!open) return null
  const start = open.index + open[0].length
  const close = lastMatch(BODY_CLOSE, source, start)
  if (!close) return null
  const title = TITLE_OPEN.exec(source)
  const titleEnd = title ? firstMatch(TITLE_CLOSE, source, title.index + title[0].length) : null
  const subject =
    title && titleEnd
      ? decodeEmailText(source.slice(title.index + title[0].length, titleEnd.index))
      : ""
  return { subject, body: source.slice(start, close.index) }
}

/**
 * A complete document again: the stored shell byte for byte, with only the
 * title text and the body inner HTML replaced. The doctype is kept when the
 * source has one and added when the source is a bare `<html>` document, so a
 * save never downgrades the bytes the read-only host serves.
 */
export function rebuildEmailDocument(source: string, fields: EmailFields): string {
  let next = DOCTYPE.test(source) ? source : `<!doctype html>${source}`

  const subject = escapeEmailText(fields.subject)
  const title = TITLE_OPEN.exec(next)
  const titleClose = title ? firstMatch(TITLE_CLOSE, next, title.index + title[0].length) : null
  if (title && titleClose) {
    next =
      next.slice(0, title.index + title[0].length) +
      subject +
      next.slice(titleClose.index)
  } else if (HEAD_OPEN.test(next)) {
    next = next.replace(HEAD_OPEN, (head) => `${head}<title>${subject}</title>`)
  } else if (BODY_OPEN.test(next)) {
    next = next.replace(BODY_OPEN, (body) => `<head><title>${subject}</title></head>${body}`)
  }

  const bodyOpen = BODY_OPEN.exec(next)
  if (!bodyOpen) return next
  const bodyStart = bodyOpen.index + bodyOpen[0].length
  const bodyClose = lastMatch(BODY_CLOSE, next, bodyStart)
  if (!bodyClose) return next
  return next.slice(0, bodyStart) + fields.body + next.slice(bodyClose.index)
}

/** Trims, drops blanks and splits a recipient field on commas or semicolons. */
export function recipientList(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

/**
 * Header lines for the Copy action. Only fields the owner filled in appear, so
 * an empty recipient row never leaves a stray `Cc:` line in the message.
 */
export function emailHeaderLines(subject: string, recipients: EmailRecipients): string[] {
  const lines: string[] = []
  for (const [label, value] of [
    ["To", recipients.to],
    ["Cc", recipients.cc],
    ["Bcc", recipients.bcc],
  ] as const) {
    const list = recipientList(value)
    if (list.length > 0) lines.push(`${label}: ${list.join(", ")}`)
  }
  const trimmed = subject.trim()
  if (trimmed.length > 0) lines.push(`Subject: ${trimmed}`)
  return lines
}

/**
 * What Copy copies: the headers the owner typed, then the complete email
 * document. Paste it into a mail client's source view or a file.
 */
export function emailCopyText(
  document: string,
  subject: string,
  recipients: EmailRecipients,
): string {
  const headers = emailHeaderLines(subject, recipients)
  return headers.length > 0 ? `${headers.join("\n")}\n\n${document}` : document
}

/**
 * The `mailto:` target for Open-in-mail-app. Mail clients take a plain-text
 * body, so the HTML is flattened to readable lines instead of pasted markup.
 */
export function emailMailtoHref(
  subject: string,
  recipients: EmailRecipients,
  body: string,
): string {
  const address = encodeURIComponent(recipientList(recipients.to).join(","))
  const query: string[] = []
  const add = (key: string, value: string) => {
    if (value.length > 0) query.push(`${key}=${encodeURIComponent(value)}`)
  }
  add("cc", recipientList(recipients.cc).join(","))
  add("bcc", recipientList(recipients.bcc).join(","))
  add("subject", subject.trim())
  add("body", emailBodyText(body))
  return query.length > 0 ? `mailto:${address}?${query.join("&")}` : `mailto:${address}`
}

/** A readable plain-text stand-in for a mailto body: no markup, no scripts. */
export function emailBodyText(html: string): string {
  return decodeEmailText(
    html
      .replace(/<\s*(?:br|hr|\/p|\/div|\/h[1-6]|\/li|\/tr|\/table)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}
