import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Static invariants of the Hans compose overlay (`compose.hans.yaml`): the
 * pinned published Hans image with no local build context, and the internal
 * `sidecars` network that keeps the MCP sidecars off `backend` while Hans
 * keeps provider egress there. Text-level like `deployment.test.ts`; it
 * cannot prove a container starts.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const HANS_COMPOSE = readFileSync(join(ROOT, "compose.hans.yaml"), "utf8")
const ENV_TEMPLATE = readFileSync(join(ROOT, "deploy/env.example"), "utf8")
const ROOT_ENV_TEMPLATE = readFileSync(join(ROOT, ".env.example"), "utf8")

/** Compose service blocks, keyed by name, as raw text. */
function serviceBlocks(source: string): Map<string, string> {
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

const SERVICES = serviceBlocks(HANS_COMPOSE)

function service(name: string): string {
  const block = SERVICES.get(name)
  if (block === undefined) throw new Error(`compose.hans.yaml has no service ${name}`)
  return block
}

describe("Hans overlay shape", () => {
  it("pins the published Hans image with no local build context", () => {
    const hans = service("hans")
    expect(hans).toContain("image: ${HANS_IMAGE:-ghcr.io/all-the-rest/hans:0.9.0}")
    expect(hans).not.toMatch(/^ {4}build:/m)
    expect(hans).toMatch(/^ {4}pull_policy: missing$/m)
    expect(hans).not.toMatch(/HANS_BUILD_CONTEXT/)
    expect(ENV_TEMPLATE).not.toMatch(/HANS_BUILD_CONTEXT/)
    expect(ROOT_ENV_TEMPLATE).not.toMatch(/HANS_BUILD_CONTEXT/)
  })

  it("keeps Hans unpublished and profile-gated", () => {
    const hans = service("hans")
    expect(hans).toMatch(/^ {4}profiles:\n {6}- hans$/m)
    expect(hans).not.toMatch(/^ {4}ports:/m)
  })

  it("puts only the sidecars on the internal network, with Hans egress on backend", () => {
    expect(HANS_COMPOSE).toMatch(/^ {2}sidecars:\n {4}internal: true$/m)
    for (const name of ["artifact-tool", "memory-tool"]) {
      const block = service(name)
      expect(block, `${name} must join the internal sidecars network`).toMatch(
        /networks:\n(?: {6}#.*\n)* {6}- sidecars$/m,
      )
      expect(block, `${name} must not sit on backend`).not.toMatch(/^\s*- backend$/m)
      expect(block, `${name} must not publish a port`).not.toMatch(/^ {4}ports:/m)
    }
    const hans = service("hans")
    expect(hans).toMatch(/^\s*- backend$/m)
    expect(hans).toMatch(/^\s*- sidecars$/m)
    // The overlay unions this with the base BFF networks (edge/backend/artifacts).
    expect(service("bff")).toMatch(/^\s*- sidecars$/m)
  })
})
