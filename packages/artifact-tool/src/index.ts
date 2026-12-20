import type { McpPrincipal } from "@openchat/mcp-http"
import { loadToolEnv } from "./env"
import { requireMcpHttpToken, serveMcpHttp } from "./http"
import { serveStdio } from "./mcp"
import type { ToolCallResult } from "./mcp"
import { DOCUMENT_READ_TOOL, DOCUMENT_TOOL } from "./mcp"
import { readDocument, writeDocument } from "./document"
import { writeApp } from "./tool"
import type { ToolDeps } from "./tool"

/**
 * Entry point for the MCP client. Reads its configuration once, then answers
 * JSON-RPC on stdin/stdout until the client closes the pipe.
 */

function formatSuccess(receipt: {
  artifactID: string
  title: string
  bytes: number
  warnings?: string[]
}): string {
  const lines = [
    `Wrote "${receipt.title}" (artifact ${receipt.artifactID}, ${receipt.bytes} bytes).`,
  ]
  for (const warning of receipt.warnings ?? []) lines.push(`Warning: ${warning}`)
  return lines.join("\n")
}

function call(deps: ToolDeps) {
  return async (
    args: unknown,
    name?: string,
    principal?: McpPrincipal,
  ): Promise<ToolCallResult> => {
    // The verified principal rides on this one request only.
    const scoped = principal ? { ...deps, principal } : deps
    if (name === DOCUMENT_READ_TOOL.name) {
      const result = await readDocument(args, scoped)
      if (!result.ok) {
        return {
          text: `Document not read. Fix exactly this and retry at most twice: ${result.error}`,
          isError: true,
        }
      }
      const { title, kind, version, versionID, content, head } = result.value
      return {
        text:
          `Read "${title}" (${kind} version ${version} ${versionID}; ` +
          `head ${head.version} ${head.versionID}). Source:\n\n${content}`,
        isError: false,
      }
    }
    if (name === DOCUMENT_TOOL.name) {
      const result = await writeDocument(args, scoped)
      if (!result.ok) {
        return {
          text: `Document not written. Fix exactly this and retry at most twice: ${result.error}`,
          isError: true,
        }
      }
      const { artifactID, title, bytes, document } = result.value
      return {
        text: `Wrote "${title}" (artifact ${artifactID}, ${bytes} bytes, ${document.kind} version ${document.version}).`,
        isError: false,
      }
    }
    const result = await writeApp(args, scoped)
    if (!result.ok) {
      return {
        text: `Artifact not written. Fix exactly this and retry at most twice: ${result.error}`,
        isError: true,
      }
    }
    return { text: formatSuccess(result.value), isError: false }
  }
}

export async function main(): Promise<void> {
  const env = loadToolEnv()
  // Hans sidecar mode (issue #65): OPENCHAT_MCP_HTTP_PORT switches the same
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
