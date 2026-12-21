/**
 * Which MCP admin affordances this deployment can actually perform. Hans
 * and the fake expose the whole surface; a Hans service user without the
 * admin role answers `unsupported` at call time, which the page then learns
 * and applies for the rest of the session.
 */
export interface McpAdminCapabilities {
  create: boolean
  test: boolean
  reconnect: boolean
  delete: boolean
  listTools: boolean
}

export type McpAdminCapability = keyof McpAdminCapabilities

/** The full admin set; a host that cannot perform one answers `unsupported`. */
export function mcpCapabilities(): McpAdminCapabilities {
  return { create: true, test: true, reconnect: true, delete: true, listTools: true }
}
