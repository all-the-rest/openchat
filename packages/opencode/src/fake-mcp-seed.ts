import type { McpServerEvents } from "@openchat/contracts"
import type { FakeToolRow } from "./fake-mcp-refresh"

/**
 * Seeded fake MCP rows and deterministic event discovery (#72): the seeded
 * `filesystem` server offers one push event; every other seeded/created
 * server honestly reports no events extension.
 */

export const CREATED_SERVER_TOOLS: readonly FakeToolRow[] = [
  {
    name: "ping",
    description: "Fake connectivity probe tool.",
    classification: "read",
    enabled: false,
    mode: "ask",
    pending: true,
    approved: false,
    inputSchema: { type: "object", properties: {} },
  },
]

export const DEFAULT_TOOLS: Readonly<Record<string, readonly FakeToolRow[]>> = {
  filesystem: [
    {
      name: "read_file",
      description: "Read a workspace file.",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
    {
      name: "write_file",
      description: "Write a workspace file.",
      classification: "write",
      enabled: true,
      mode: "ask",
      pending: false,
      approved: true,
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
      },
    },
    {
      name: "stat_file",
      description: "Show metadata for a workspace file.",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
  ],
  github: [
    {
      name: "create_issue",
      description: "Create an issue in a repository.",
      classification: "write",
      enabled: false,
      mode: "ask",
      pending: true,
      approved: false,
      inputSchema: {
        type: "object",
        properties: { repo: { type: "string" }, title: { type: "string" } },
      },
    },
  ],
}


export function fakeMcpServerEvents(name: string): McpServerEvents {
  if (name === "filesystem") {
    return {
      name,
      status: "ready",
      eventsCapable: true,
      events: [
        {
          name: "file-changed",
          description: "A workspace file changed.",
          delivery: ["push"],
          requiresArgs: false,
        },
        {
          name: "file-deleted",
          description: "A workspace file was deleted.",
          delivery: ["pull"],
          requiresArgs: false,
        },
        {
          name: "file-indexed",
          description: "A workspace file was indexed.",
          delivery: ["push"],
          requiresArgs: true,
        },
      ],
    }
  }
  return { name, status: "unsupported", eventsCapable: false, events: [] }
}
