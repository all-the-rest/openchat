import { createServer, type AddressInfo, type Server, type Socket } from "node:net"
import { afterEach, describe, expect, it } from "vitest"
import {
  createEmailProbe,
  isBlockedProbeAddress,
  isPrivateMailHost,
  type EmailProbeAccount,
} from "../src/email-probe"

const open: Server[] = []

afterEach(async () => {
  await Promise.all(
    open.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        }),
    ),
  )
})

function listen(server: Server): Promise<number> {
  open.push(server)
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port))
  })
}

/** Minimal IMAP stub: greeting, one tagged login, logout. */
async function imap(options: { auth?: "ok" | "bad"; silent?: boolean } = {}): Promise<number> {
  const server = createServer((socket: Socket) => {
    // The probe destroys its socket on purpose; the stub must not crash on that.
    socket.on("error", () => {})
    if (options.silent) return
    socket.write("* OK stub ready\r\n")
    let buffer = ""
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8")
      let index: number
      while ((index = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (/^a1 (LOGIN|AUTHENTICATE)/.test(line)) {
          socket.write(options.auth === "bad" ? "a1 NO invalid credentials\r\n" : "a1 OK logged in\r\n")
        }
        if (line.startsWith("a2 LOGOUT")) socket.end("a2 OK bye\r\n")
      }
    })
  })
  return listen(server)
}

/** Minimal SMTP stub: greeting, EHLO, one AUTH, QUIT. */
async function smtp(options: { auth?: "ok" | "bad" } = {}): Promise<number> {
  const server = createServer((socket: Socket) => {
    socket.on("error", () => {})
    socket.write("220 stub ESMTP\r\n")
    let buffer = ""
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8")
      let index: number
      while ((index = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (line.startsWith("EHLO")) socket.write("250-stub\r\n250 AUTH PLAIN XOAUTH2\r\n")
        else if (line.startsWith("AUTH")) {
          socket.write(options.auth === "bad" ? "535 5.7.8 denied\r\n" : "235 2.7.0 accepted\r\n")
        } else if (line.startsWith("QUIT")) socket.end("221 bye\r\n")
      }
    })
  })
  return listen(server)
}

function account(ports: { imap: number; smtp: number }, overrides: Partial<EmailProbeAccount> = {}): EmailProbeAccount {
  return {
    address: "me@example.com",
    username: "me@example.com",
    imap: { host: "127.0.0.1", port: ports.imap, secure: false },
    smtp: { host: "127.0.0.1", port: ports.smtp, secure: false },
    authKind: "password",
    secret: { password: "app-password-value" },
    ...overrides,
  }
}

describe("email probe target vetting", () => {
  it("refuses link-local and metadata addresses but keeps private mail servers reachable", () => {
    for (const address of [
      "169.254.169.254",
      "169.254.1.1",
      "::ffff:169.254.169.254",
      "fe80::1",
      "0.0.0.0",
      "::",
    ]) {
      expect(isBlockedProbeAddress(address), address).toBe(true)
    }
    for (const address of ["127.0.0.1", "10.1.2.3", "192.168.1.10", "::1", "fd00::1"]) {
      expect(isBlockedProbeAddress(address), address).toBe(false)
    }
  })

  it("answers unreachable without connecting when the host is a metadata address", async () => {
    const result = await createEmailProbe({ timeoutMs: 1000 })(
      account(
        { imap: 1, smtp: 1 },
        {
          imap: { host: "169.254.169.254", port: 993, secure: true },
          smtp: { host: "169.254.169.254", port: 465, secure: true },
        },
      ),
    )
    expect(result).toEqual({ ok: false, code: "imap_unreachable" })
  })
})

describe("email probe", () => {
  it("logs in to IMAP and authenticates SMTP, answering only `ok`", async () => {
    const ports = { imap: await imap(), smtp: await smtp() }
    const result = await createEmailProbe({ timeoutMs: 1000 })(account(ports))
    expect(result).toEqual({ ok: true, code: "ok" })
    expect(JSON.stringify(result)).not.toContain("app-password-value")
  })

  it("separates an IMAP refusal from an SMTP refusal", async () => {
    const imapBad = await createEmailProbe({ timeoutMs: 1000 })(
      account({ imap: await imap({ auth: "bad" }), smtp: await smtp() }),
    )
    expect(imapBad).toEqual({ ok: false, code: "imap_auth" })

    const smtpBad = await createEmailProbe({ timeoutMs: 1000 })(
      account({ imap: await imap(), smtp: await smtp({ auth: "bad" }) }),
    )
    expect(smtpBad).toEqual({ ok: false, code: "smtp_auth" })
  })

  it("answers a fixed unreachable code for a closed port", async () => {
    const ports = { imap: await imap(), smtp: await smtp() }
    // A fresh server port that is closed again: connection refused.
    const closed = createServer()
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", () => resolve()))
    const deadPort = (closed.address() as AddressInfo).port
    await new Promise<void>((resolve) => closed.close(() => resolve()))
    const result = await createEmailProbe({ timeoutMs: 1000 })(
      account(ports, { imap: { host: "127.0.0.1", port: deadPort, secure: false } }),
    )
    expect(result).toEqual({ ok: false, code: "imap_unreachable" })
  })

  it("answers imap_tls when TLS is required but the server speaks plaintext", async () => {
    const ports = { imap: await imap(), smtp: await smtp() }
    const result = await createEmailProbe({ timeoutMs: 1000 })(
      account(ports, { imap: { host: "127.0.0.1", port: ports.imap, secure: true } }),
    )
    expect(result).toEqual({ ok: false, code: "imap_tls" })
  })

  it("bounds a silent server with the timeout", async () => {
    const ports = { imap: await imap({ silent: true }), smtp: await smtp() }
    const result = await createEmailProbe({ timeoutMs: 100 })(account(ports))
    expect(result).toEqual({ ok: false, code: "timeout" })
  })

  it("refreshes an OAuth2 token and uses XOAUTH2 for both servers", async () => {
    const ports = { imap: await imap(), smtp: await smtp() }
    const calls: string[] = []
    const fetchImpl = (async (input: string | URL | Request) => {
      calls.push(String(input))
      return new Response(JSON.stringify({ access_token: "fresh-token" }), { status: 200 })
    }) as typeof fetch
    const result = await createEmailProbe({ timeoutMs: 1000, fetch: fetchImpl })(
      account(ports, {
        authKind: "oauth2",
        secret: {
          refreshToken: "refresh-value",
          tokenUrl: "https://accounts.example.com/token",
          clientId: "client",
        },
      }),
    )
    expect(result).toEqual({ ok: true, code: "ok" })
    expect(calls).toEqual(["https://accounts.example.com/token"])
  })

  it("answers oauth_failed when no token can be resolved", async () => {
    const ports = { imap: await imap(), smtp: await smtp() }
    const fetchImpl = (async () => new Response("denied", { status: 400 })) as typeof fetch
    const result = await createEmailProbe({ timeoutMs: 1000, fetch: fetchImpl })(
      account(ports, {
        authKind: "oauth2",
        secret: { refreshToken: "r", tokenUrl: "https://accounts.example.com/token" },
      }),
    )
    expect(result).toEqual({ ok: false, code: "oauth_failed" })
    // Without any credential the probe never touches the network.
    const none = await createEmailProbe({ timeoutMs: 1000 })(
      account(ports, { authKind: "oauth2", secret: {} }),
    )
    expect(none).toEqual({ ok: false, code: "oauth_failed" })
  })

  it("allows plaintext credentials only on hosts that cannot be the internet", () => {
    expect(isPrivateMailHost("127.0.0.1")).toBe(true)
    expect(isPrivateMailHost("localhost")).toBe(true)
    expect(isPrivateMailHost("192.168.1.4")).toBe(true)
    expect(isPrivateMailHost("::1")).toBe(true)
    expect(isPrivateMailHost("imap.example.com")).toBe(false)
    expect(isPrivateMailHost("8.8.8.8")).toBe(false)
  })
})
