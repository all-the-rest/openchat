/**
 * Directory merge for the per-principal file trees (#94, slice B).
 *
 * The stores keep images and session files under a hash of the principal, so a
 * legacy principal's tree has to be reachable from the admin's id too. The
 * source is kept (a rollback or Basic-mode boot still reads it), so this is a
 * copy of the missing entries, never a move.
 *
 * Every file is copied to a temporary sibling and renamed into place, so an
 * interrupted merge never leaves a truncated file at a path a later boot would
 * treat as already copied.
 */
import { randomUUID } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs"
import { basename, dirname, join } from "node:path"

const DIR_MODE = 0o700
/** Bounds for one walk: a hostile tree must not keep the boot busy. */
const MAX_MERGE_ENTRIES = 10_000
const MAX_MERGE_DEPTH = 64

type CopyFile = (source: string, destination: string) => void

export interface DirectoryMergeOptions {
  /** Copy at most this many file bytes; whole files only. */
  maxBytes?: number
  /** Entries visited before the walk stops; defaults to a fixed bound. */
  maxEntries?: number
  /** Directory nesting before the walk stops; defaults to a fixed bound. */
  maxDepth?: number
  /** Test seam: defaults to `copyFileSync`. */
  copy?: CopyFile
}

export interface DirectoryMergeResult {
  files: number
  bytes: number
}

/** `lstat` that answers undefined for a missing path (dangling links count as present). */
function entryStat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false })
}

/**
 * Summed file bytes below a directory; unreadable entries count as zero.
 * `budget.entries` is shared across the recursion, so a tree with very many
 * entries answers `Infinity` instead of walking without bound.
 */
export function treeBytes(directory: string, budget: { entries: number }): number {
  let entries
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return 0
  }
  let total = 0
  for (const entry of entries) {
    if (budget.entries <= 0) return Number.POSITIVE_INFINITY
    budget.entries -= 1
    const path = join(directory, entry.name)
    if (entry.isDirectory()) total += treeBytes(path, budget)
    else if (entry.isFile()) {
      try {
        total += statSync(path).size
      } catch {
        // A vanished file counts as zero, like a missing sheet.
      }
    }
  }
  return total
}

/**
 * Copies one regular file atomically: the bytes go to a temporary sibling and
 * are renamed over the final path. Returns false when the source is not a
 * regular file or the destination already exists (an existing entry wins).
 */
export function copyFileAtomic(from: string, to: string): boolean {
  const source = entryStat(from)
  if (!source?.isFile() || entryStat(to)) return false
  const directory = dirname(to)
  mkdirSync(directory, { recursive: true, mode: DIR_MODE })
  chmodSync(directory, DIR_MODE)
  const temporary = join(directory, `.${basename(to)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    copyFileSync(from, temporary)
    chmodSync(temporary, source.mode & 0o777)
    renameSync(temporary, to)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
  return true
}

interface MergeBudget {
  remaining: number
  entries: number
  maxDepth: number
  copy: CopyFile
  files: number
  bytes: number
}

/** Copies one file via a temp sibling; the caller checked that it fits. */
function copyWithBudget(from: string, to: string, budget: MergeBudget): void {
  const temporary = join(dirname(to), `.${basename(to)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    budget.copy(from, temporary)
    chmodSync(temporary, lstatSync(from).mode & 0o777)
    renameSync(temporary, to)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

function mergeInto(source: string, target: string, budget: MergeBudget, depth: number): void {
  if (depth > budget.maxDepth || budget.entries <= 0) return
  const sourceStat = entryStat(source)
  if (!sourceStat?.isDirectory()) return
  const targetStat = entryStat(target)
  // A non-directory at the target (including a planted symlink) is left alone.
  if (targetStat && !targetStat.isDirectory()) return
  mkdirSync(target, { recursive: true, mode: DIR_MODE })
  // Never chmod through a planted symlink: only a real directory is tightened.
  chmodSync(target, DIR_MODE)

  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (budget.entries <= 0) return
    budget.entries -= 1
    const from = join(source, entry.name)
    const to = join(target, entry.name)
    if (entry.isDirectory()) {
      mergeInto(from, to, budget, depth + 1)
      continue
    }
    if (!entry.isFile() || entryStat(to)) continue
    const size = lstatSync(from).size
    // Whole files only: a file that does not fit is skipped, never truncated.
    if (size > budget.remaining) continue
    copyWithBudget(from, to, budget)
    budget.remaining -= size
    budget.bytes += size
    budget.files += 1
  }
}

/**
 * Copies entries missing from `target`, recursively. Existing target entries
 * win. Symlinks and special files are never followed; only real directories
 * and regular files are merged. Files are copied atomically, and `maxBytes`
 * bounds the copied bytes.
 */
export function mergeDirectory(
  source: string,
  target: string,
  options: DirectoryMergeOptions = {},
): DirectoryMergeResult {
  const budget: MergeBudget = {
    remaining: options.maxBytes ?? Number.POSITIVE_INFINITY,
    entries: options.maxEntries ?? MAX_MERGE_ENTRIES,
    maxDepth: options.maxDepth ?? MAX_MERGE_DEPTH,
    copy: options.copy ?? copyFileSync,
    files: 0,
    bytes: 0,
  }
  mergeInto(source, target, budget, 0)
  return { files: budget.files, bytes: budget.bytes }
}
