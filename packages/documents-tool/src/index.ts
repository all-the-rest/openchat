import { loadToolEnv } from "./env"
import { requireMcpHttpToken, serveMcpHttp } from "./http"
import { serveStdio } from "./mcp"
import type { ToolCall } from "./mcp"
import { callDocumentsTool } from "./tool"
import type { ToolDeps } from "./tool"

/**
 * Entry point for the MCP client. Reads its configuration once, then answers
 * JSON-RPC on stdin/stdout until the client closes the pipe, or serves the
 * stateless HTTP endpoint when `OPENCHAT_MCP_HTTP_PORT` is set (Hans sidecar).
 * Every call is a thin POST through the BFF; a BFF failure becomes
 * `isError: true` with its fixed code/message line, never an upstream fragment
 * or a leaked token.
 */

function call(deps: ToolDeps): ToolCall {
  return async (name, args, principal) => {
    // The verified principal rides on this one request only.
    const scoped = principal ? { ...deps, principal } : deps
    const result = await callDocumentsTool(name, args, scoped)
    if (!result.ok) return { text: result.error, isError: true }
    return { text: JSON.stringify(result.result), isError: !result.result.ok }
  }
}

export async function main(): Promise<void> {
  const env = loadToolEnv()
  // Hans sidecar mode (issue #107): OPENCHAT_MCP_HTTP_PORT switches the same
  // handler from stdio to the stateless HTTP endpoint; unset keeps stdio.
  const httpPort = Number(process.env.OPENCHAT_MCP_HTTP_PORT)
  if (Number.isInteger(httpPort) && httpPort > 0) {
    // Fail closed: HTTP mode without a real bearer token refuses to start.
    let httpToken: string
    try {
      httpToken = requireMcpHttpToken(process.env.OPENCHAT_MCP_HTTP_TOKEN)
    } catch (error) {
      console.error(error instanceof Error ? error.message : "invalid OPENCHAT_MCP_HTTP_TOKEN")
      process.exit(1)
    }
    await serveMcpHttp(call({ bffUrl: env.bffUrl, token: env.token }), httpPort, {
      token: httpToken,
      ...(env.principal ? { principal: env.principal } : {}),
    })
    return
  }
  await serveStdio({
    input: process.stdin,
    output: process.stdout,
    call: call({ bffUrl: env.bffUrl, token: env.token }),
  })
}

await main()
