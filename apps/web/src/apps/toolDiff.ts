import type { McpToolPolicy } from "@openchat/contracts"

/** One refresh's worth of inventory change, grouped for the review prompt. */
export interface ToolDiff {
  added: McpToolPolicy[]
  changed: McpToolPolicy[]
  removed: McpToolPolicy[]
}

/**
 * Compares the approved snapshot with the current inventory. A tool
 * counts as changed when its description, classification or input schema
 * differs, when both sides carry fingerprints that differ, when the host
 * newly flags it pending-review, or when a pending tool's live text or
 * classification departs from the approved snapshot the host carries —
 * changed and new tools come back pending and never silently enabled, so
 * that transition is itself the change signal. Removed tools are
 * reported from the snapshot; their policy rows are gone in the detail.
 */
export function diffMcpTools(
  before: readonly McpToolPolicy[],
  after: readonly McpToolPolicy[],
): ToolDiff {
  const beforeByName = new Map(before.map((tool) => [tool.name, tool]))
  const afterByName = new Map(after.map((tool) => [tool.name, tool]))
  const added: McpToolPolicy[] = []
  const changed: McpToolPolicy[] = []
  const removed: McpToolPolicy[] = []
  for (const tool of after) {
    const previous = beforeByName.get(tool.name)
    if (previous === undefined) added.push(tool)
    else if (isChanged(previous, tool)) changed.push(tool)
  }
  for (const tool of before) {
    if (!afterByName.has(tool.name)) removed.push(tool)
  }
  return { added, changed, removed }
}

function isChanged(before: McpToolPolicy, after: McpToolPolicy): boolean {
  if (after.pending && !before.pending) return true
  // A pending tool whose live text/classification departs from the
  // approved snapshot the host carries counts as changed even when the
  // snapshot pair itself is unchanged since load (first-expand case).
  if (after.pending) {
    if (
      typeof after.approvedDescription === "string" &&
      after.approvedDescription.length > 0 &&
      after.approvedDescription !== after.description
    ) {
      return true
    }
    if (
      typeof after.approvedClassification === "string" &&
      after.approvedClassification.length > 0 &&
      after.approvedClassification !== after.classification
    ) {
      return true
    }
  }
  if (before.description !== after.description) return true
  if (before.classification !== after.classification) return true
  if (
    before.fingerprint !== undefined &&
    after.fingerprint !== undefined &&
    before.fingerprint !== after.fingerprint
  ) {
    return true
  }
  return schemaText(before.inputSchema) !== schemaText(after.inputSchema)
}

function schemaText(schema: unknown): string {
  if (schema === undefined) return ""
  try {
    return JSON.stringify(schema) ?? ""
  } catch {
    return ""
  }
}

export function diffHasChanges(diff: ToolDiff): boolean {
  return diff.added.length > 0 || diff.changed.length > 0 || diff.removed.length > 0
}
