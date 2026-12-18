import { readFileSync } from "node:fs"
import { GOOGLE_MESSAGES, GoogleError } from "../errors"

/**
 * Shared MCP surface of the Google service's two endpoints (#106, slice B):
 * the subset Hans' `url` transport needs (`initialize`, `ping`, `tools/list`,
 * `tools/call`), newline-free JSON-RPC over the shared `@openchat/mcp-http`
 * transport. Each endpoint keeps its own tool list and dispatcher, so Gmail
 * and Calendar tools never see each other's arguments.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"]
export const DEFAULT_PROTOCOL_VERSION = "2025-06-18"

const PACKAGE_MANIFEST = new URL("../../package.json", import.meta.url)
export const FALLBACK_VERSION = "0.0.0-dev"

export interface ToolAnnotations {
  readOnlyHint: boolean
  destructiveHint: boolean
}

export interface ToolDefinition {
  name: string
  title: string
  description: string
  inputSchema: {
    type: "object"
    properties: Record<string, unknown>
    required?: string[]
    additionalProperties: false
  }
  annotations: ToolAnnotations
}

export interface ToolCallResult {
  text: string
  isError: boolean
}

/** The dispatcher: tool name + validated arguments → compact text. */
export type ToolCall = (name: string, args: unknown) => Promise<ToolCallResult>

export type JsonRpcId = string | number | null

export interface JsonRpcResponse {
  jsonrpc: "2.0"
  id: JsonRpcId
  result?: unknown
  error?: { code: number; message: string }
}

export interface ToolSurface {
  serverName: string
  serverVersion: string
  tools: readonly ToolDefinition[]
}

/** The token boundary the tools consume (decision 6: no HTTP token route). */
export interface TokenAccess {
  accessToken(): Promise<string>
}

/** Operator-facing switches shared by the mail and calendar tools. */
export interface GoogleToolConfig {
  allowDirectSend: boolean
  defaultTimeZone: string
}

/** A caller mistake with a fixed message; never carries upstream text. */
export class ToolInputError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Read `version` from the service manifest, falling back on any bad value. */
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

function negotiateProtocol(requested: unknown): string {
  if (typeof requested === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
    return requested
  }
  return DEFAULT_PROTOCOL_VERSION
}

function failure(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } }
}

function toolContent(result: ToolCallResult): unknown {
  return {
    content: [{ type: "text", text: result.text }],
    ...(result.isError ? { isError: true } : {}),
  }
}

/**
 * Formats a caught tool failure. Caller mistakes and Google failures keep
 * their fixed code/message; anything unexpected becomes one opaque line so a
 * stack, address or upstream body can never leak into a tool result.
 */
export function toolError(error: unknown): ToolCallResult {
  if (error instanceof ToolInputError) return { text: error.message, isError: true }
  if (error instanceof GoogleError) {
    return { text: `${error.code}: ${error.message}`, isError: true }
  }
  return { text: "internal: the tool failed", isError: true }
}

/** One JSON-RPC message in, one answer or `null` (notification) out. */
export async function handleToolRpc(
  message: unknown,
  call: ToolCall,
  surface: ToolSurface,
): Promise<JsonRpcResponse | null> {
  if (!isRecord(message)) return failure(null, -32700, "Parse error")
  const rawId = message.id
  const id: JsonRpcId = typeof rawId === "string" || typeof rawId === "number" ? rawId : null
  const method = typeof message.method === "string" ? message.method : undefined
  if (!method) return failure(id, -32600, "Invalid Request")
  // A message without an id is a notification: never answered.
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
          serverInfo: { name: surface.serverName, version: surface.serverVersion },
        },
      }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} }
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: [...surface.tools] } }
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : ""
      if (!surface.tools.some((tool) => tool.name === name)) {
        return failure(id, -32602, "Unknown tool")
      }
      try {
        const result = await call(name, isRecord(params.arguments) ? params.arguments : {})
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

/** Fixed one-line error text; the detail names a field/constraint, never a value. */
export function invalid(detail: string): never {
  throw new ToolInputError(`invalid_request: ${detail}`)
}

/** The fixed `send_disabled` refusal: no send, no silent draft. */
export const SEND_DISABLED = "send_disabled: direct sending is off; use create_draft instead"

export { GOOGLE_MESSAGES }
