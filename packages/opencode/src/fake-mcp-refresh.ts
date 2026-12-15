import type { McpToolMode } from "@openchat/contracts"

/** One fake tool row; the detail view derives the contract policy from it. */
export interface FakeToolRow {
  name: string
  description: string
  classification: string
  enabled: boolean
  mode: McpToolMode
  pending: boolean
  approved: boolean
  fingerprint?: string
  approvedDescription?: string | null
  approvedClassification?: string | null
  inputSchema?: unknown
}

/**
 * The fake's deterministic refresh change for `filesystem` (#71): the first
 * refresh discovers one new tool (`list_directory`, pending review), reports
 * `write_file` changed since approval (new description, pending review, no
 * longer enabled), and drops `stat_file`. Applying it is one-shot per fake
 * instance, so later refreshes are plain re-reads and the approved state
 * sticks — the same shape Hans reports after a real re-discovery.
 */
export function applyFakeFilesystemRefresh(tools: FakeToolRow[]): void {
  const write = tools.find((tool) => tool.name === "write_file")
  if (write) {
    write.approvedDescription = write.description
    write.approvedClassification = write.classification
    write.description = "Overwrite a workspace file."
    write.pending = true
    write.approved = false
    write.enabled = false
    write.fingerprint = "fake-write_file-2"
  }
  const stat = tools.findIndex((tool) => tool.name === "stat_file")
  if (stat >= 0) tools.splice(stat, 1)
  if (!tools.some((tool) => tool.name === "list_directory")) {
    tools.push({
      name: "list_directory",
      description: "List a workspace directory.",
      classification: "read",
      enabled: false,
      mode: "ask",
      pending: true,
      approved: false,
      approvedDescription: null,
      approvedClassification: null,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    })
  }
}
