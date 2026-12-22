/**
 * Raw upstream transport for the browser live stream (openchat#221).
 *
 * One TCP/TLS connection per upgrade: write the WebSocket handshake, read the
 * response head with a hard cap and the caller's deadline, and destroy the
 * socket on every failure so a hung or hostile Hans cannot leak connections.
 */
import { connect as netConnect } from "node:net"
import type { Duplex } from "node:stream"
import { connect as tlsConnect } from "node:tls"

/** Largest handshake response head accepted from the upstream. */
const MAX_HANDSHAKE_HEAD = 16 * 1024

/** One raw upstream handshake; tests inject their own fakes. */
export interface BrowserUpstream {
  socket: Duplex
  head: Buffer
  rest: Buffer
}

export type BrowserConnect = (input: {
  url: URL
  headers: Record<string, string>
  /** Aborted when the BFF's connect/handshake deadline expires. */
  signal: AbortSignal
}) => Promise<BrowserUpstream>

function handshakeRequest(pathname: string, headers: Record<string, string>): string {
  const lines = [`GET ${pathname} HTTP/1.1`]
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`)
  return `${lines.join("\r\n")}\r\n\r\n`
}

/**
 * Reads a handshake response head. The socket is paused on success (the bridge
 * resumes it) and destroyed on error, oversize or abort, so a rejected
 * handshake never leaves the upstream connection open.
 */
export function readUpstreamHead(socket: Duplex, signal?: AbortSignal): Promise<BrowserUpstream> {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0)
    let settled = false
    const cleanup = () => {
      socket.off("data", onData)
      socket.off("error", onError)
      signal?.removeEventListener("abort", onAbort)
    }
    const fail = (error: Error) => {
      if (settled) return
      settled = true
      cleanup()
      socket.destroy()
      reject(error)
    }
    const onError = (error: Error) => fail(error)
    const onAbort = () => fail(new Error("Hans handshake timed out"))
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      const end = buffer.indexOf("\r\n\r\n")
      if (end < 0) {
        if (buffer.length > MAX_HANDSHAKE_HEAD) fail(new Error("Hans handshake head oversized"))
        return
      }
      settled = true
      cleanup()
      // Back to paused: the bridge resumes the flow once both pipes are on.
      socket.pause()
      resolve({ socket, head: buffer.subarray(0, end + 4), rest: buffer.subarray(end + 4) })
    }
    if (signal?.aborted) {
      fail(new Error("Hans handshake timed out"))
      return
    }
    signal?.addEventListener("abort", onAbort, { once: true })
    socket.on("data", onData)
    socket.once("error", onError)
  })
}

/** Default transport: raw TCP/TLS to Hans, then our own handshake bytes. */
export const rawConnect: BrowserConnect = async ({ url, headers, signal }) => {
  const secure = url.protocol === "https:"
  const port = Number(url.port || (secure ? 443 : 80))
  const socket: Duplex = secure
    ? tlsConnect({ host: url.hostname, port, servername: url.hostname })
    : netConnect({ host: url.hostname, port })
  const onAbort = () => socket.destroy(new Error("Hans connection timed out"))
  signal.addEventListener("abort", onAbort, { once: true })
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once(secure ? "secureConnect" : "connect", resolve)
      socket.once("error", reject)
    })
    if (signal.aborted) throw new Error("Hans connection aborted")
    socket.write(handshakeRequest(url.pathname, headers))
    return await readUpstreamHead(socket, signal)
  } finally {
    signal.removeEventListener("abort", onAbort)
  }
}
