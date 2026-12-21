import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

/**
 * Shared text-level access to `compose.hans.yaml` for the static overlay
 * tests. Compose service blocks are read as raw text, keyed by name.
 */

export const ROOT = resolve(import.meta.dirname, "..", "..", "..")
export const HANS_COMPOSE = readFileSync(join(ROOT, "compose.hans.yaml"), "utf8")

/** Compose service blocks, keyed by name, as raw text. */
export function serviceBlocks(source: string): Map<string, string> {
  const blocks = new Map<string, string[]>()
  let inServices = false
  let current: string | undefined

  for (const line of source.split("\n")) {
    if (/^[A-Za-z]/.test(line)) {
      inServices = line.startsWith("services:")
      current = undefined
      continue
    }
    if (!inServices) continue
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line)
    const name = header?.[1]
    if (name !== undefined) {
      current = name
      blocks.set(name, [])
      continue
    }
    if (current !== undefined) blocks.get(current)?.push(line)
  }

  return new Map([...blocks].map(([name, lines]) => [name, lines.join("\n")]))
}

export const SERVICES = serviceBlocks(HANS_COMPOSE)

export function service(name: string): string {
  const block = SERVICES.get(name)
  if (block === undefined) throw new Error(`compose.hans.yaml has no service ${name}`)
  return block
}

/** A service's `networks:` list entries (list form only), sorted. */
export function networksOf(name: string): string[] {
  const match = /^ {4}networks:\n((?: {6}- \S+\n?)+)/m.exec(service(name))
  if (match === null) return []
  return (match[1] ?? "")
    .split("\n")
    .map((line) => line.trim().replace(/^- /, ""))
    .filter((entry) => entry !== "")
    .sort()
}
