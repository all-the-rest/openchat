import type { ServerInfo } from "@openchat/contracts"

/**
 * Which MCP admin affordances this deployment can actually perform. The
 * live OpenCode host adds/removes servers through the pinned client's
 * experimental endpoints but has no probe, reconnect or per-tool inventory
 * (those answer `unsupported`), so those affordances are absent there —
 * the same capability honesty as the pin item in the chat menu. Hans and
 * the fake expose the whole surface; a Hans service user without the admin
 * role answers `unsupported` at call time, which the page then learns and
 * applies for the rest of the session.
 */
export interface McpAdminCapabilities {
  create: boolean
  test: boolean
  reconnect: boolean
  delete: boolean
  listTools: boolean
}

export type McpAdminCapability = keyof McpAdminCapabilities

/** Static per-mode capabilities; `null` (unknown yet) assumes the full set. */
export function mcpCapabilities(mode: ServerInfo["mode"] | null): McpAdminCapabilities {
  if (mode === "live") {
    return { create: true, test: false, reconnect: false, delete: true, listTools: false }
  }
  return { create: true, test: true, reconnect: true, delete: true, listTools: true }
}
