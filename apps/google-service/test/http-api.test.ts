import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it } from "vitest"
import { serveHttp } from "../src/http-api"
import { INTERNAL_TOKEN, makeHarness } from "./harness"

const servers: Server[] = []
const cleanups: Array<() => void> = []

function stop(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve())
    // fetch keeps sockets alive; without this close() would wait forever.
    server.closeAllConnections()
  })
}

afterEach(async () => {
  for (const server of servers.splice(0)) await stop(server)
  for (const cleanup of cleanups.splice(0)) cleanup()
})

describe("serveHttp body bound", () => {
  it("answers 413 for an oversized body and still serves a small one", async () => {
    const h = await makeHarness()
    cleanups.push(h.cleanup)
    const server = await serveHttp(h.app, 0, "127.0.0.1")
    servers.push(server)
    const port = (server.address() as AddressInfo).port
    const base = `http://127.0.0.1:${port}`
    const headers = { authorization: `Bearer ${INTERNAL_TOKEN}` }
    // 64 KiB > the 16 KiB cap: drained, never buffered, never reaching the app.
    const oversized = await fetch(`${base}/internal/google/disconnect`, {
      method: "POST",
      headers,
      body: "x".repeat(64 * 1024),
    })
    expect(oversized.status).toBe(413)
    const accepted = await fetch(`${base}/internal/google/disconnect`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: "{}",
    })
    expect(accepted.status).toBe(200)
  })
})
