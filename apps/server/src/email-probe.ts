import { lookup } from "node:dns/promises"
import { BlockList, isIP, connect as netConnect, type Socket } from "node:net"
import { connect as tlsConnect } from "node:tls"
import type {
  EmailAuthKind,
  EmailServerSettings,
  EmailTestCode,
  EmailTestResult,
} from "@openchat/contracts"
import type { EmailAccountSecret } from "./email-store"

/**
 * Test-connection probe (#161): one authenticated IMAP login and one SMTP
 * authentication with the stored mailbox settings, bounded in time and size.
 *
 * Only the mailbox owner's own stored credential is used, and only a fixed
 * code is returned: server banners, TLS errors and OAuth bodies never cross
 * (an OAuth error body can quote the client secret). Nothing is logged.
 *
 * TLS is implicit only (`secure: true`, e.g. 993/465). A non-secure endpoint is
 * probed without STARTTLS, so credentials are sent only when the host is
 * loopback/private; anything else answers the `*_tls` code instead.
 */

const DEFAULT_TIMEOUT_MS = 5_000
const MAX_BYTES = 64 * 1024

export interface EmailProbeAccount {
  address: string
  username: string
  imap: EmailServerSettings
  smtp: EmailServerSettings
  authKind: EmailAuthKind
  secret: EmailAccountSecret
}

export interface EmailProbeOptions {
  timeoutMs?: number
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch
}

export type EmailProbe = (account: EmailProbeAccount) => Promise<EmailTestResult>

class ProbeFailure extends Error {
  readonly code: EmailTestCode

  constructor(code: EmailTestCode) {
    super(code)
    this.name = "ProbeFailure"
    this.code = code
  }
}

function transportCode(label: "imap" | "smtp", error: unknown): EmailTestCode {
  const code = String((error as NodeJS.ErrnoException)?.code ?? "")
  // A plaintext server answering a TLS handshake is ERR_SSL_WRONG_VERSION_NUMBER;
  // both that and a certificate problem are a TLS answer, not "unreachable".
  if (code.startsWith("CERT_") || code.startsWith("ERR_SSL") || code.includes("TLS")) {
    return label === "imap" ? "imap_tls" : "smtp_tls"
  }
  return label === "imap" ? "imap_unreachable" : "smtp_unreachable"
}

/**
 * Addresses the probe must never touch: link-local (which carries the cloud
 * metadata endpoints) and the unspecified address. Loopback and RFC 1918
 * ranges stay reachable: a self-hosted mail server is a legitimate target.
 */
const BLOCKED = new BlockList()
BLOCKED.addSubnet("169.254.0.0", 16, "ipv4")
BLOCKED.addSubnet("fe80::", 10, "ipv6")
BLOCKED.addAddress("0.0.0.0", "ipv4")
BLOCKED.addAddress("::", "ipv6")

export function isBlockedProbeAddress(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "")
  // An IPv4-mapped IPv6 literal is still the IPv4 address for routing.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normalized)
  if (mapped?.[1] !== undefined) return BLOCKED.check(mapped[1], "ipv4")
  const family = isIP(normalized)
  if (family === 4) return BLOCKED.check(normalized, "ipv4")
  if (family === 6) return BLOCKED.check(normalized, "ipv6")
  return false
}

/**
 * Resolves a mailbox host and refuses blocked addresses before connecting.
 * The returned address is what the socket connects to, so a second DNS answer
 * cannot rebind the target between the check and the connection.
 */
async function vettedAddress(host: string, label: "imap" | "smtp"): Promise<string> {
  const unreachable: EmailTestCode = label === "imap" ? "imap_unreachable" : "smtp_unreachable"
  let rows: Array<{ address: string }>
  try {
    rows = await lookup(host, { all: true, verbatim: true })
  } catch {
    throw new ProbeFailure(unreachable)
  }
  const first = rows[0]
  if (first === undefined) throw new ProbeFailure(unreachable)
  for (const row of rows) {
    if (isBlockedProbeAddress(row.address)) throw new ProbeFailure(unreachable)
  }
  return first.address
}

async function open(
  settings: EmailServerSettings,
  timeoutMs: number,
  label: "imap" | "smtp",
): Promise<Socket> {
  const address = await vettedAddress(settings.host, label)
  return new Promise((resolve, reject) => {
    const socket = settings.secure
      ? tlsConnect({
          host: address,
          port: settings.port,
          // SNI takes a name only; an IP literal would be ignored with a warning.
          servername: isIP(settings.host) ? undefined : settings.host,
        })
      : netConnect({ host: address, port: settings.port })
    const timer = setTimeout(() => {
      socket.destroy()
      reject(new ProbeFailure("timeout"))
    }, timeoutMs)
    const ready = settings.secure ? "secureConnect" : "connect"
    socket.once(ready, () => {
      clearTimeout(timer)
      socket.setTimeout(timeoutMs, () => socket.destroy(new ProbeFailure("timeout")))
      resolve(socket)
    })
    socket.once("error", (error) => {
      clearTimeout(timer)
      reject(new ProbeFailure(transportCode(label, error)))
    })
  })
}

/** Buffered line reader over the socket, capped so a banner cannot grow memory. */
class Reader {
  private readonly iterator: AsyncIterator<Buffer>
  private buffer = ""
  private bytes = 0

  constructor(
    socket: Socket,
    private readonly label: "imap" | "smtp",
  ) {
    this.iterator = socket[Symbol.asyncIterator]() as AsyncIterator<Buffer>
  }

  async line(): Promise<string> {
    for (;;) {
      const index = this.buffer.indexOf("\n")
      if (index !== -1) {
        const line = this.buffer.slice(0, index).replace(/\r$/, "")
        this.buffer = this.buffer.slice(index + 1)
        return line
      }
      const next = await this.iterator.next()
      if (next.done) {
        throw new ProbeFailure(this.label === "imap" ? "imap_unreachable" : "smtp_unreachable")
      }
      this.bytes += next.value.length
      if (this.bytes > MAX_BYTES) {
        throw new ProbeFailure(this.label === "imap" ? "imap_unreachable" : "smtp_unreachable")
      }
      this.buffer += next.value.toString("utf8")
    }
  }
}

/** IMAP quoted string: only backslash and quote are special; controls stripped. */
function quote(value: string): string {
  return `"${value
    .replace(/[\u0000\r\n]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')}"`
}

function xoauth2(user: string, token: string): string {
  return Buffer.from(`user=${user}\x01auth=Bearer ${token}\x01\x01`, "utf8").toString("base64")
}

/** Plaintext credential AUTH is limited to hosts that cannot be the internet. */
export function isPrivateMailHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "")
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local")) return true
  if (!isIP(name)) return !name.includes(".")
  if (name.includes(":")) return name === "::1" || /^f[cd]/i.test(name)
  const [a = 0, b = 0] = name.split(".").map(Number)
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

async function checkImap(
  account: EmailProbeAccount,
  token: string | undefined,
  timeoutMs: number,
): Promise<void> {
  if (!account.imap.secure && !isPrivateMailHost(account.imap.host)) throw new ProbeFailure("imap_tls")
  const socket = await open(account.imap, timeoutMs, "imap")
  const reader = new Reader(socket, "imap")
  try {
    const greeting = await reader.line()
    if (!greeting.startsWith("* OK") && !greeting.startsWith("* PREAUTH")) {
      throw new ProbeFailure("imap_unreachable")
    }
    const command =
      account.authKind === "password"
        ? `a1 LOGIN ${quote(account.username)} ${quote(account.secret.password ?? "")}`
        : `a1 AUTHENTICATE XOAUTH2 ${xoauth2(account.username, token ?? "")}`
    socket.write(`${command}\r\n`)
    for (;;) {
      const line = await reader.line()
      if (!line.startsWith("a1 ")) continue
      if (!/^a1 OK/.test(line)) throw new ProbeFailure("imap_auth")
      break
    }
    socket.write("a2 LOGOUT\r\n")
  } finally {
    socket.destroy()
  }
}

interface SmtpResponse {
  code: string
  lines: string[]
}

async function smtpResponse(reader: Reader): Promise<SmtpResponse> {
  const lines: string[] = []
  for (;;) {
    const line = await reader.line()
    lines.push(line)
    if (/^\d{3} /.test(line)) return { code: line.slice(0, 3), lines }
    if (!/^\d{3}-/.test(line)) throw new ProbeFailure("smtp_unreachable")
  }
}

async function checkSmtp(
  account: EmailProbeAccount,
  token: string | undefined,
  timeoutMs: number,
): Promise<void> {
  if (!account.smtp.secure && !isPrivateMailHost(account.smtp.host)) throw new ProbeFailure("smtp_tls")
  const socket = await open(account.smtp, timeoutMs, "smtp")
  const reader = new Reader(socket, "smtp")
  try {
    if ((await smtpResponse(reader)).code !== "220") throw new ProbeFailure("smtp_unreachable")
    socket.write("EHLO openchat.local\r\n")
    const ehlo = await smtpResponse(reader)
    if (ehlo.code !== "250") throw new ProbeFailure("smtp_unreachable")
    const auth =
      account.authKind === "password"
        ? `AUTH PLAIN ${Buffer.from(`\0${account.username}\0${account.secret.password ?? ""}`, "utf8").toString("base64")}`
        : `AUTH XOAUTH2 ${xoauth2(account.username, token ?? "")}`
    socket.write(`${auth}\r\n`)
    const answer = await smtpResponse(reader)
    if (answer.code !== "235") throw new ProbeFailure("smtp_auth")
    socket.write("QUIT\r\n")
  } finally {
    socket.destroy()
  }
}

/**
 * Resolves an OAuth2 access token: a stored static one wins, else one refresh
 * against the account's https token URL. A failed or malformed answer is one
 * fixed code; the body is never read into the result.
 */
async function oauthToken(
  account: EmailProbeAccount,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<string | undefined> {
  const { accessToken, refreshToken, tokenUrl, clientId, clientSecret } = account.secret
  if (accessToken) return accessToken
  // The create schema already requires https; re-check so a stored value can
  // never send a client secret over plaintext even if the store is tampered with.
  if (!refreshToken || !tokenUrl || !tokenUrl.startsWith("https://")) return undefined
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken })
  if (clientId) body.set("client_id", clientId)
  if (clientSecret) body.set("client_secret", clientSecret)
  try {
    const response = await fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) return undefined
    const raw = (await response.json()) as unknown
    const token =
      typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).access_token : null
    return typeof token === "string" && token.length > 0 ? token : undefined
  } catch {
    return undefined
  }
}

export function createEmailProbe(options: EmailProbeOptions = {}): EmailProbe {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const fetchImpl = options.fetch ?? fetch
  return async (account) => {
    try {
      const token =
        account.authKind === "oauth2"
          ? await oauthToken(account, fetchImpl, timeoutMs)
          : undefined
      if (account.authKind === "oauth2" && token === undefined) {
        return { ok: false, code: "oauth_failed" }
      }
      await checkImap(account, token, timeoutMs)
      await checkSmtp(account, token, timeoutMs)
      return { ok: true, code: "ok" }
    } catch (error) {
      if (error instanceof ProbeFailure) return { ok: false, code: error.code }
      // Anything unexpected is still only a fixed code: never upstream text.
      return { ok: false, code: "unsupported" }
    }
  }
}
