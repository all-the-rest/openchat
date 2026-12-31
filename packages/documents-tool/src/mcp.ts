import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import type { McpPrincipal } from "@openchat/mcp-http"
import {
  DOCUMENTS_CONVERT_TOOL,
  DOCUMENTS_FILL_TOOL,
} from "@openchat/python-tool/tool-definitions"

/**
 * The MCP surface: one stdio/HTTP server next to the BFF. It speaks the subset
 * OpenCode/Hans needs (`initialize`, `ping`, `tools/list`, `tools/call`),
 * newline-delimited JSON-RPC on stdio and one POST per message over HTTP.
 * Every tool is forwarded to the BFF by the caller; there is no filesystem,
 * no service token and no second tool implementation here.
 */

export const SERVER_NAME = "openchat-documents"

/** The manifest owns `version`; a literal here would silently drift. */
export const PACKAGE_MANIFEST = new URL("../package.json", import.meta.url)
export const FALLBACK_VERSION = "0.0.0-dev"

/** Newest first; the first entry is the fallback for an unknown request. */
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"]
export const DEFAULT_PROTOCOL_VERSION = "2025-06-18"

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Read `version` from a manifest, falling back on any missing or malformed value. */
export function readManifestVersion(manifest: URL = PACKAGE_MANIFEST): string {
  try {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"))
    if (isRecord(parsed) && typeof parsed.version === "string" && parsed.version.length > 0) {
      return parsed.version
    }
  } catch {
    // Fall through to the placeholder.
  }
  return FALLBACK_VERSION
}

export const SERVER_VERSION = readManifestVersion()

export interface ToolCallResult {
  text: string
  isError: boolean
}

/**
 * The caller receives the tool name, arguments and (when the HTTP transport
 * verified Hans' signed assertion) the end-user principal.
 */
export type ToolCall = (
  name: string,
  args: unknown,
  principal?: McpPrincipal,
) => Promise<ToolCallResult>

export type JsonRpcId = string | number | null

export interface JsonRpcSuccess {
  jsonrpc: "2.0"
  id: JsonRpcId
  result: unknown
}

export interface JsonRpcFailure {
  jsonrpc: "2.0"
  id: JsonRpcId
  error: { code: number; message: string }
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure

/**
 * Three chat-file document tools, including offline HTML to PDF. `docx_from_text` and
 * the archive tools need the sandboxed Python runtime, which neither the BFF
 * nor this sidecar carries, so they are deliberately absent here.
 */
export const HTML_PDF_TOOL = {
  name: "documents_html_to_pdf",
  title: "Create a PDF from HTML",
  description: "Render self-contained HTML and inline CSS to a selectable-text A4 PDF in the current chat. No external resources are fetched. Returns a downloadable file receipt; input cap 200,000 UTF-8 bytes.",
  inputSchema: {
    type: "object",
    properties: {
      sessionID: { type: "string", description: "The current chat session ID." },
      name: { type: "string", description: "Optional simple filename stem, without .pdf." },
      html: { type: "string", description: "Self-contained HTML. Selected images use bloodpdf://asset-KEY as img src." },
      assets: {
        type: "array", maxItems: 4, items: {
          type: "object", additionalProperties: false,
          required: ["key", "name", "sha256", "mime", "size"],
          properties: {
            key: { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$" },
            name: { type: "string" }, sha256: { type: "string", pattern: "^[0-9a-f]{64}$" },
            mime: { enum: ["image/png", "image/jpeg"] },
            size: { type: "integer", minimum: 1, maximum: 2097152 },
          },
        },
      },
    },
    required: ["sessionID", "html"],
    additionalProperties: false,
  },
} as const
export const LIST_ASSETS_TOOL = {
  name: "documents_list_assets",
  title: "List current chat files",
  description: "List up to 50 current-chat file references (name, SHA-256, MIME, size), without file data. For more results pass the last returned name as after. Use PNG/JPEG references with documents_html_to_pdf.",
  inputSchema: {
    type: "object",
    properties: { sessionID: { type: "string" }, after: { type: "string" } },
    required: ["sessionID"],
    additionalProperties: false,
  },
} as const
export const DOCUMENTS_TOOLS = [DOCUMENTS_FILL_TOOL, DOCUMENTS_CONVERT_TOOL] as const

function advertisedTools(signedSessions: boolean) {
  return signedSessions ? [...DOCUMENTS_TOOLS, HTML_PDF_TOOL, LIST_ASSETS_TOOL] : [...DOCUMENTS_TOOLS]
}

function failure(id: JsonRpcId, code: number, message: string): JsonRpcFailure {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function negotiateProtocol(requested: unknown): string {
  if (typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested
  }
  return DEFAULT_PROTOCOL_VERSION
}

function toolContent(result: ToolCallResult): unknown {
  return {
    content: [{ type: "text", text: result.text }],
    ...(result.isError ? { isError: true } : {}),
  }
}

/** One JSON-RPC message in, one answer or `null` out. Pure and offline-testable. */
export async function handleRpc(
  message: unknown,
  call: ToolCall,
  principal?: McpPrincipal,
  signedSessions = false,
): Promise<JsonRpcResponse | null> {
  if (!isRecord(message)) return failure(null, -32700, "Parse error")

  const rawId = message.id
  const id: JsonRpcId = typeof rawId === "string" || typeof rawId === "number" ? rawId : null
  const method = typeof message.method === "string" ? message.method : undefined
  if (!method) return failure(id, -32600, "Invalid Request")
  if (rawId === undefined) return null

  const params = isRecord(message.params) ? message.params : {}

  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiateProtocol(params.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        },
      }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} }
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: advertisedTools(signedSessions) } }
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : ""
      if (!advertisedTools(signedSessions).some((tool) => tool.name === name)) return failure(id, -32602, "Unknown tool")
      const args = isRecord(params.arguments) ? params.arguments : {}
      if ((name === HTML_PDF_TOOL.name || name === LIST_ASSETS_TOOL.name) && (!principal?.session || args.sessionID !== principal.session)) {
        return { jsonrpc: "2.0", id, result: toolContent({
          text: "sessionID: HTML PDF requires the authenticated current chat",
          isError: true,
        }) }
      }
      try {
        const result = await call(name, args, principal)
        return { jsonrpc: "2.0", id, result: toolContent(result) }
      } catch {
        return {
          jsonrpc: "2.0",
          id,
          result: toolContent({ text: "internal: the tool failed", isError: true }),
        }
      }
    }
    default:
      return failure(id, -32601, "Method not found")
  }
}

/** Reads one JSON-RPC message per line until the input closes. */
export async function serveStdio(options: {
  input: Readable
  output: Writable
  call: ToolCall
}): Promise<void> {
  const lines = createInterface({ input: options.input, crlfDelay: Infinity })
  for await (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue

    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed) as unknown
    } catch {
      options.output.write(`${JSON.stringify(failure(null, -32700, "Parse error"))}\n`)
      continue
    }

    const response = await handleRpc(parsed, options.call)
    if (response) options.output.write(`${JSON.stringify(response)}\n`)
  }
}
