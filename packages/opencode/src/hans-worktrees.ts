import type { CreateWorktreeRequest, WorktreeInfo } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansHttpError, type HansClient } from "./hans-client"
import { asRecord } from "./hans-normalize"
import type { Sanitize } from "./hans-sanitize"
import { WorktreeDirtyError } from "./worktree-errors"

function trimSlash(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path
}

/** Hans reports workspace-relative paths; the contract exposes absolute ones. */
function absolutePath(workspace: string, relative: string): string {
  const root = trimSlash(workspace)
  if (relative === "." || relative.length === 0) return root
  if (relative.startsWith("/")) return relative
  return root === "/" ? `/${relative}` : `${root}/${relative}`
}

/** Converts a listed absolute directory back to the relative query Hans takes. */
export function relativeWorktreeDirectory(directory: string, workspace: string): string {
  const target = trimSlash(directory)
  const root = trimSlash(workspace)
  if (target === root) return "."
  if (target.startsWith(`${root}/`)) return target.slice(root.length + 1)
  if (!target.startsWith("/")) return target.replace(/^\.\//, "")
  throw new BackendError("invalid", "Worktree directory must be inside the workspace")
}

/**
 * Maps one Hans worktree row `{path,branch,head,detached}`. Hans paths are
 * relative to the workspace, so the contract `directory` is made absolute;
 * `head` and `detached` have no contract field and are dropped.
 */
export function normalizeWorktree(
  raw: unknown,
  workspace: string,
  sanitize: Sanitize,
): WorktreeInfo | null {
  const record = asRecord(raw)
  if (!record) return null
  if (typeof record.path !== "string") return null
  const path = sanitize(record.path).trim()
  if (path.length === 0) return null
  const info: WorktreeInfo = { directory: absolutePath(workspace, path) }
  const branch = typeof record.branch === "string" ? sanitize(record.branch).trim() : ""
  if (branch.length > 0) info.branch = branch
  return info
}

export function normalizeWorktreeList(
  raw: unknown,
  workspace: string,
  sanitize: Sanitize,
): WorktreeInfo[] {
  if (!Array.isArray(raw)) return []
  const out: WorktreeInfo[] = []
  for (const item of raw) {
    const info = normalizeWorktree(item, workspace, sanitize)
    if (info) out.push(info)
  }
  return out
}

export async function listHansWorktrees(
  client: HansClient,
  workspace: string,
): Promise<WorktreeInfo[]> {
  const raw = await client.requestJson<unknown>("GET", "/api/worktrees")
  return normalizeWorktreeList(asRecord(raw)?.data, workspace, client.sanitize)
}

export async function createHansWorktree(
  client: HansClient,
  workspace: string,
  input: CreateWorktreeRequest,
): Promise<WorktreeInfo> {
  // Hans' create route accepts only `branch` and `from`; `name` is a display
  // field it cannot store or return, so it is rejected instead of dropped.
  if (input.name !== undefined) {
    throw new BackendError(
      "unsupported",
      "Hans worktrees do not support a display name (hans#59)",
    )
  }
  const body: Record<string, unknown> = { branch: input.branch }
  if (input.from !== undefined) body.from = input.from
  const raw = await client.requestJson<unknown>("POST", "/api/worktrees", body)
  const created = normalizeWorktree(raw, workspace, client.sanitize)
  if (!created) {
    throw new BackendError("unavailable", "Hans backend returned an invalid worktree")
  }
  return created
}

export async function removeHansWorktree(
  client: HansClient,
  workspace: string,
  directory: string,
  force: boolean,
): Promise<void> {
  const relative = relativeWorktreeDirectory(directory, workspace)
  const query = `directory=${encodeURIComponent(relative)}&force=${force ? "true" : "false"}`
  try {
    await client.requestJson<unknown>("DELETE", `/api/worktrees?${query}`)
  } catch (error) {
    // Hans answers 409 on a dirty tree without `force`; map it to the distinct
    // dirty error the BFF turns into `worktree_dirty`. Other conflicts pass on.
    if (
      !force &&
      error instanceof HansHttpError &&
      error.status === 409 &&
      /uncommitted/i.test(error.message)
    ) {
      throw new WorktreeDirtyError()
    }
    throw error
  }
}
