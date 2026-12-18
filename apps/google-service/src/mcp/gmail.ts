import { handleToolRpc, SERVER_VERSION, type ToolCall, type ToolSurface } from "./common"
import { GMAIL_TOOLS, callGmailTool, type GmailToolDeps } from "./gmail-tools"

/** Gmail MCP endpoint (#106, slice B): its own tool list, never Calendar's. */
export const GMAIL_SERVER_NAME = "openchat-gmail"

const SURFACE: ToolSurface = {
  serverName: GMAIL_SERVER_NAME,
  serverVersion: SERVER_VERSION,
  tools: GMAIL_TOOLS,
}

export function gmailCall(deps: GmailToolDeps): ToolCall {
  return (name, args) => callGmailTool(name, args, deps)
}

export function handleGmailRpc(message: unknown, call: ToolCall): Promise<unknown> {
  return handleToolRpc(message, call, SURFACE)
}
