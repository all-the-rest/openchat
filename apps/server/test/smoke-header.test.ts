import { createServer } from "node:http"
import type { Server } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import { runSmoke } from "../src/smoke"
import { runCli } from "../src/smoke-args"

/**
 * Header mode has no password form: the smoke tool reports the gate's
 * `authMode` from `/api/auth/me` and sends no credential. This stub plays the
 * gate (every request is already authenticated) so the mode can be exercised
 * without a browser or an Authentik instance.
 */

const servers: Server[] = []

function startStub(options: { meStatus?: number } = {}): Promise<string> {
  const server = createServer((request, response) => {
    const url = request.url ?? "/"
    if (url === "/healthz") {
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ ok: true, mode: "hans", version: "test" }))
      return
    }
    if (url === "/api/auth/me") {
      const status = options.meStatus ?? 200
      response.statusCode = status
      response.setHeader("content-type", "application/json")
      response.end(
        status === 200
          ? JSON.stringify({ user: "owner", role: "super-admin", authMode: "header" })
          : JSON.stringify({ error: { code: "no_account_for_identity" } }),
      )
      return
    }
    if (url === "/api/info") {
      response.setHeader("content-type", "application/json")
      response.end(JSON.stringify({ server: { mode: "hans", workspace: "/workspace" } }))
      return
    }
    if (url === "/api/events") {
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
      })
      response.write("retry: 2000\n\n")
      const timer = setTimeout(() => response.write(": heartbeat\n\n"), 20)
      request.on("close", () => clearTimeout(timer))
      return
    }
    response.statusCode = 404
    response.end()
  })
  servers.push(server)
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      if (typeof address === "string" || address === null) throw new Error("Unexpected address")
      resolve(`http://127.0.0.1:${address.port}`)
    })
  })
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections()
          server.close(() => resolve())
        }),
    ),
  )
})

describe("header-mode smoke", () => {
  it("reports the gate identity instead of logging in", async () => {
    const baseUrl = await startStub()
    const result = await runSmoke({
      baseUrl,
      password: "",
      headerMode: true,
      streamMs: 300,
      heartbeatMs: 500,
    })

    expect(result.failed).toBe(0)
    const login = result.checks.find((entry) => entry.name === "login")
    expect(login?.ok).toBe(true)
    expect(login?.detail).toContain("no password form")
    expect(login?.detail).toContain("authMode=header")
  })

  it("fails the login check when the gate has no identity", async () => {
    const baseUrl = await startStub({ meStatus: 401 })
    const result = await runSmoke({ baseUrl, password: "", headerMode: true, streamMs: 50 })
    const login = result.checks.find((entry) => entry.name === "login")
    expect(login?.ok).toBe(false)
    expect(login?.detail).toContain("run behind the Authentik gate")
  })

  it("needs no password from the CLI", async () => {
    const baseUrl = await startStub()
    const lines: string[] = []
    const code = await runCli(
      ["--url", baseUrl, "--stream-ms", "300", "--heartbeat-ms", "500"],
      { AUTH_MODE: "header" },
      { log: (line) => lines.push(line) },
    )
    expect(code).toBe(0)
    expect(lines.at(-1)).toBe("smoke: PASS")
  })
})
