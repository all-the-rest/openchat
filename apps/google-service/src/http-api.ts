import { createServer } from "node:http"
import type { IncomingMessage, Server } from "node:http"
import { Hono } from "hono"
import { GoogleError, googleErrorStatus } from "./errors"
import { registerInternalGoogleRoutes, type InternalGoogleDeps } from "./internal/routes"

/** Matches the route reader's bound: internal bodies are tiny JSON. */
const MAX_BODY_BYTES = 16 * 1024

/**
 * HTTP composition of the Google service (#106): `/healthz` plus the
 * bearer-guarded `/internal/google/*` routes. One process, one internal
 * listener in slice A (the MCP listener arrives with the Gmail/Calendar tools).
 *
 * The node adapter is deliberately small: the service is reachable only from
 * the BFF on an internal compose network, bodies are JSON and bounded by the
 * route reader, and no streaming or cookie surface exists.
 */
export function createGoogleApi(deps: InternalGoogleDeps): Hono {
  const app = new Hono()
  app.get("/healthz", (c) => c.json({ ok: true }))
  app.onError((error, c) => {
    c.header("Cache-Control", "no-store")
    if (error instanceof GoogleError) {
      return c.json(
        { error: { code: error.code } },
        googleErrorStatus(error.code) as 400,
      )
    }
    // Unknown failures stay opaque: no stack, no message, no upstream text.
    return c.json({ error: { code: "internal_error" } }, 500)
  })
  registerInternalGoogleRoutes(app, deps)
  return app
}

function headersFrom(request: IncomingMessage): Headers {
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  return headers
}

/**
 * Serves the Hono app on `host:port`; resolves once the listener is bound.
 *
 * The body is bounded while reading: once a request exceeds the cap the
 * excess is drained but never buffered, and the request is answered 413
 * without reaching the app.
 */
export function serveHttp(
  app: Hono,
  port: number,
  host = "0.0.0.0",
): Promise<Server> {
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of request) {
        const buffer = chunk as Buffer
        size += buffer.length
        if (size > MAX_BODY_BYTES) continue
        chunks.push(buffer)
      }
      if (size > MAX_BODY_BYTES) {
        response.statusCode = 413
        response.setHeader("cache-control", "no-store")
        response.end()
        return
      }
      const body = Buffer.concat(chunks)
      const url = `http://${request.headers.host ?? "127.0.0.1"}${request.url ?? "/"}`
      const method = request.method ?? "GET"
      const fetchRequest = new Request(url, {
        method,
        headers: headersFrom(request),
        body:
          method === "GET" || method === "HEAD" || body.length === 0
            ? undefined
            : new Uint8Array(body),
      })
      const answer = await app.fetch(fetchRequest)
      response.statusCode = answer.status
      answer.headers.forEach((value, name) => response.setHeader(name, value))
      response.end(Buffer.from(await answer.arrayBuffer()))
    })().catch(() => {
      if (!response.headersSent) {
        response.statusCode = 500
        response.end()
      } else {
        response.end()
      }
    })
  })
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, host, () => resolve(server))
  })
}
