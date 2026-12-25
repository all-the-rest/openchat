/**
 * Ratchet counter: first-party source files over a line ceiling.
 *
 * Default mode counts first-party code files over 400 lines (ceiling):
 * `apps/**\/*.{ts,tsx,mts,cts,css}`, `packages/**\/*.{ts,tsx,mts,cts}`,
 * `scripts/**\/*.{ts,mts,cts}`. `--rust` switches the scope to first-party
 * `.rs` files in `apps`, `packages` and `scripts` with a default ceiling of
 * 600 lines. `--limit <n>` overrides the ceiling with any positive integer.
 * Generated output, vendored trees, Rust build artifacts (`target`) and
 * declaration files (`.d.ts`, `.d.mts`, `.d.cts`) are skipped. The skipped
 * directory names (`node_modules`, `dist`, `.vite`, `coverage`, `test-results`,
 * `ui-review`, `target`) match as a path segment at any depth, not only at the
 * top level. `apps/web/screenshots/**` stays in scope because it is
 * first-party code even though it is not a functional test.
 *
 * Line counting follows `wc -l`: a trailing newline does not add a line.
 *
 * By default the counter prints only the integer number of over-limit files.
 * `--excess` prints the sum of `lines - limit` over over-limit files instead.
 * `--list` prints one `<lines>\t<path>` line per over-limit file for humans.
 * `--root <dir>` points the walk at another tree; the tests use it with a
 * temporary fixture.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const SKIP = new Set([
  "node_modules",
  "dist",
  ".vite",
  "coverage",
  "test-results",
  "ui-review",
  "target",
])
const DECLARATION_FILE = /\.d\.(?:ts|mts|cts)$/

/** Which extensions count as first-party code per top-level scope. */
export const CODE_SCOPES: Record<string, RegExp> = {
  apps: /\.(?:tsx?|mts|cts|css)$/,
  packages: /\.(?:tsx?|mts|cts)$/,
  scripts: /\.(?:ts|mts|cts)$/,
}

/** First-party Rust sources per top-level scope. */
export const RUST_SCOPES: Record<string, RegExp> = {
  apps: /\.rs$/,
  packages: /\.rs$/,
  scripts: /\.rs$/,
}

export const LIMIT = 400
export const RUST_LIMIT = 600

export function lineCount(text: string): number {
  if (text.length === 0) return 0
  const lines = text.split("\n")
  return text.endsWith("\n") ? lines.length - 1 : lines.length
}

function skipped(rel: string): boolean {
  return rel.split("/").some((segment) => SKIP.has(segment))
}

function walk(dir: string, scope: RegExp, relDir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${relDir}/${entry.name}`
    if (skipped(rel)) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(path, scope, rel, out)
      continue
    }
    if (!scope.test(entry.name) || DECLARATION_FILE.test(entry.name)) continue
    out.push(path)
  }
}

/** First-party source files under `root`, as absolute paths, sorted. */
export function codeFiles(
  root: string,
  scopes: Record<string, RegExp> = CODE_SCOPES,
): string[] {
  const files: string[] = []
  for (const [top, scope] of Object.entries(scopes)) {
    const start = join(root, top)
    if (existsSync(start)) walk(start, scope, top, files)
  }
  return files.sort()
}

/** Files over `limit` lines under `root`, sorted by path. */
export function longFiles(
  root: string,
  limit: number = LIMIT,
  scopes: Record<string, RegExp> = CODE_SCOPES,
): Array<{ file: string; lines: number }> {
  return codeFiles(root, scopes)
    .map((path) => ({
      file: relative(root, path).split("\\").join("/"),
      lines: lineCount(readFileSync(path, "utf8")),
    }))
    .filter((entry) => entry.lines > limit)
}

/** Sum of `lines - limit` over files over `limit` lines under `root`. */
export function excessLines(
  root: string,
  limit: number = LIMIT,
  scopes: Record<string, RegExp> = CODE_SCOPES,
): number {
  return longFiles(root, limit, scopes).reduce(
    (total, { lines }) => total + lines - limit,
    0,
  )
}

interface Options {
  root: string
  list: boolean
  rust: boolean
  excess: boolean
  limit: number | undefined
}

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

function parseLimit(value: string | undefined, flag: string): number {
  if (!value || !/^[1-9]\d*$/.test(value)) fail(`${flag} needs a positive integer`)
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) fail(`${flag} needs a positive integer`)
  return parsed
}

function options(argv: string[]): Options {
  let root = ROOT
  let list = false
  let rust = false
  let excess = false
  let limit: number | undefined
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? ""
    if (argument === "--list") list = true
    else if (argument === "--rust") rust = true
    else if (argument === "--excess") excess = true
    else if (argument === "--limit") {
      limit = parseLimit(argv[index + 1], "--limit")
      index += 1
    } else if (argument.startsWith("--limit=")) {
      limit = parseLimit(argument.slice("--limit=".length), "--limit")
    } else if (argument === "--root") {
      const value = argv[index + 1]
      if (!value) fail("--root needs a directory")
      root = resolve(value)
      index += 1
    } else if (argument.startsWith("--root=")) {
      root = resolve(argument.slice("--root=".length))
    } else fail(`unknown argument: ${argument}`)
  }
  return { root, list, rust, excess, limit }
}

function main(): void {
  const { root, list, rust, excess, limit } = options(process.argv.slice(2))
  const ceiling = limit ?? (rust ? RUST_LIMIT : LIMIT)
  const scopes = rust ? RUST_SCOPES : CODE_SCOPES
  if (list) {
    for (const { file, lines } of longFiles(root, ceiling, scopes)) {
      console.log(`${lines}\t${file}`)
    }
    return
  }
  console.log(
    excess ? excessLines(root, ceiling, scopes) : longFiles(root, ceiling, scopes).length,
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
