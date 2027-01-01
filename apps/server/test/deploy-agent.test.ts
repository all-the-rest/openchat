import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The deploy-agent stack (issue #220): one production compose that pulls every
 * image from GHCR, and the OIDC workflow that rolls it out. Static checks only:
 * no Docker daemon and no deploy-agent are reached from the test suite.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), "utf8")

const PRODUCTION = read("deploy", "compose.yaml")
const DEPLOY_WORKFLOW = read(".github", "workflows", "deploy.yml")
const RELEASE_WORKFLOW = read(".github", "workflows", "release.yml")
const BFF_DOCKERFILE = read("deploy", "Dockerfile.bff")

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

const SERVICES = serviceBlocks(PRODUCTION)

function service(name: string): string {
  const block = SERVICES.get(name)
  if (block === undefined) throw new Error(`deploy/compose.yaml has no service ${name}`)
  return block
}

function images(): Array<[string, string]> {
  return [...SERVICES].flatMap(([name, block]) => {
    const image = /^ {4}image: (\S+)$/m.exec(block)?.[1]
    return image === undefined ? [] : [[name, image] as [string, string]]
  })
}

function releaseMatrixImages(): string[] {
  return [...RELEASE_WORKFLOW.matchAll(/^ +- image: (\S+)$/gm)].map((match) => match[1] ?? "")
}

/** The dedented `run:` script of one named step in a workflow. */
function stepScript(workflow: string, name: string): string {
  const lines = workflow.split("\n")
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`)
  expect(start, `${name} step`).toBeGreaterThan(-1)
  const indent = (lines[start] ?? "").length - (lines[start] ?? "").trimStart().length

  let runStart = -1
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (line.trim() !== "" && line.length - line.trimStart().length <= indent) break
    if (line.trim() === "run: |") {
      runStart = i
      break
    }
  }
  expect(runStart, `${name} has a run block`).toBeGreaterThan(-1)

  const runIndent = ((lines[runStart + 1] ?? "").match(/^\s*/)?.[0] ?? "").length
  const script: string[] = []
  for (let i = runStart + 1; i < lines.length; i++) {
    const line = lines[i] ?? ""
    if (line.trim() === "") {
      script.push("")
      continue
    }
    if (line.length - line.trimStart().length < runIndent) break
    script.push(line.slice(runIndent))
  }
  return script.join("\n")
}

describe("deploy candidate selection", () => {
  it("keeps the repo root free of higher-priority compose candidates", () => {
    // The deploy-agent picks the first existing candidate in this order:
    // compose.yaml, compose.yml, docker-compose.yaml, docker-compose.yml,
    // then deploy/compose.yaml. A root file would shadow the production stack
    // and deploy the dev stack instead, so the dev compose lives in
    // compose.dev.yaml (not a candidate).
    for (const candidate of [
      "compose.yaml",
      "compose.yml",
      "docker-compose.yaml",
      "docker-compose.yml",
    ]) {
      expect(existsSync(join(ROOT, candidate)), `${candidate} must not exist at the repo root`).toBe(
        false,
      )
    }
    expect(existsSync(join(ROOT, "deploy", "compose.yaml"))).toBe(true)
  })
})

describe("production compose (deploy/compose.yaml)", () => {
  it("merges the base stack, the Hans overlay and the remote overlay", () => {
    const union = new Set<string>()
    for (const file of [
      ["compose.dev.yaml"],
      ["compose.hans.yaml"],
      ["deploy", "remote", "compose.yaml"],
    ]) {
      for (const name of serviceBlocks(read(...file)).keys()) union.add(name)
    }
    expect(union.size).toBeGreaterThan(10)
    expect([...SERVICES.keys()].sort()).toEqual([...union].sort())
  })

  it("keeps the first-boot Hans admin password optional (#222)", () => {
    // Cleared after first boot: a required interpolation would block every
    // later compose command. The Hans entrypoint enforces it on first boot.
    expect(PRODUCTION).toContain("HANS_ADMIN_PASSWORD: ${HANS_ADMIN_PASSWORD:-}")
    expect(PRODUCTION).not.toContain("${HANS_ADMIN_PASSWORD:?")
  })

  it("pulls every OpenChat image from GHCR instead of building it", () => {
    expect(PRODUCTION).not.toMatch(/^\s+build:/m)
    expect(PRODUCTION).not.toMatch(/openchat-[a-z-]+:\$\{OPENCHAT_TAG/)

    const repository = images().filter(([, image]) => image.startsWith("ghcr.io/all-the-rest/openchat/"))
    expect(repository.length).toBeGreaterThanOrEqual(11)
    for (const [name, image] of repository) {
      expect(image, `${name} must use the deploy tag`).toBe(
        `ghcr.io/all-the-rest/openchat/${name}:\${DEPLOY_IMAGE_TAG:-latest}`,
      )
    }

    // The only other image is the pinned disk gate.
    const other = images().filter(([, image]) => !image.startsWith("ghcr.io/all-the-rest/openchat/"))
    expect(other.map(([name]) => name)).toEqual(["disks-ready"])
    expect(other[0]?.[1]).toMatch(/^alpine:3@sha256:[0-9a-f]{64}$/)
  })

  it("publishes an image for every service the production stack runs", () => {
    const matrix = releaseMatrixImages()
    for (const [name, image] of images()) {
      if (!image.startsWith("ghcr.io/all-the-rest/openchat/")) continue
      expect(matrix, `release.yml must publish ${name}`).toContain(name)
    }
  })

  it("keeps the edge external and publishes no port", () => {
    expect(PRODUCTION).toMatch(/^ {2}edge:\n {4}external: true\n {4}name: webnet$/m)
    expect(PRODUCTION).not.toMatch(/^\s+ports:/m)
    for (const alias of ["openchat-bff", "openchat-artifact-host"]) {
      expect(PRODUCTION).toContain(`- ${alias}`)
    }
  })

  it("starts the Hans stack without a profile and keeps google/email optional", () => {
    const profiled = [...SERVICES]
      .filter(([, block]) => /^ {4}profiles:$/m.test(block))
      .map(([name]) => name)
      .sort()
    expect(profiled).toEqual(["email-mcp", "google-service"])
    for (const name of ["hans", "artifact-tool", "memory-tool", "documents-tool", "llm-proxy", "stt"]) {
      expect(service(name), `${name} must start by default`).not.toMatch(/^ {4}profiles:$/m)
    }
  })

  it("gates every disk consumer on the mounted disk images", () => {
    const gate = service("disks-ready")
    expect(gate.match(/\.openchat-disk/g)).toHaveLength(4)
    for (const name of ["bff", "artifact-host", "documents", "hans"]) {
      expect(service(name), `${name} must wait for the disks`).toContain(
        "condition: service_completed_successfully",
      )
    }
    expect(service("bff")).toMatch(
      /^\s*- \/opt\/stacks\/openchat\/disks\/artifacts:\/artifacts$/m,
    )
    expect(service("hans")).toMatch(/^\s*- \/opt\/stacks\/openchat\/disks\/hans-data:\/data$/m)
  })

  it("keeps secrets as interpolations from the host .env", () => {
    for (const key of [
      "SESSION_SECRET",
      "ARTIFACT_SIGNING_KEY",
      "MEMORY_INTERNAL_TOKEN",
      "DOCUMENTS_TOKEN",
    ]) {
      expect(PRODUCTION, `${key} must come from .env`).toContain(`${key}: \${${key}`)
    }
    expect(PRODUCTION).not.toMatch(
      /^.*(?:PASSWORD|SECRET|SIGNING_KEY|API_KEY).*:\s*["']?[A-Za-z0-9+/=]{16,}/m,
    )
  })
})

describe("deploy workflow", () => {
  it("requests an OIDC token for the deploy audience and nothing long-lived", () => {
    expect(DEPLOY_WORKFLOW).toContain("id-token: write")
    expect(DEPLOY_WORKFLOW).toContain("&audience=deploy-vps")
    expect(DEPLOY_WORKFLOW).toContain("$ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    // No SSH key, no stored secret: the token is the only credential.
    expect(DEPLOY_WORKFLOW).not.toMatch(/secrets\./)
    expect(DEPLOY_WORKFLOW).not.toMatch(/\bssh\b|ssh-key|private_key/)
  })

  it("calls the deploy-agent for the openchat stack and only from main", () => {
    // The deploy-agent stack name is always <owner>_<repo>; the bare
    // "openchat" was rejected with 403 stack_not_allowed even though the
    // host allowlist already contains all-the-rest/*.
    expect(DEPLOY_WORKFLOW).toContain("--arg stack all-the-rest_openchat")
    expect(DEPLOY_WORKFLOW).toContain('"$DEPLOY_URL/v1/deploy"')
    expect(DEPLOY_WORKFLOW).toContain("vars.DEPLOY_URL")
    expect(DEPLOY_WORKFLOW).toContain("github.ref == 'refs/heads/main'")
    // A fork's main must not mint a token for the real endpoint.
    expect(DEPLOY_WORKFLOW).toContain("github.repository == 'all-the-rest/openchat'")
    // OIDC is minted only on workflow_dispatch: the agent hard-forbids workflow_run.
    expect(DEPLOY_WORKFLOW).toContain("github.event_name == 'workflow_dispatch'")
    expect(DEPLOY_WORKFLOW).not.toMatch(/^ {2}push:/m)
    // A pinch of the rollout: an exact tag is always sent, an aborted request is not retried.
    expect(DEPLOY_WORKFLOW).toContain("{stack: $stack, image_tag: $tag}")
    expect(DEPLOY_WORKFLOW).toContain("environment: production")
    expect(DEPLOY_WORKFLOW).not.toContain("--retry 600")
    expect(DEPLOY_WORKFLOW).toMatch(/--max-time 600 -X POST/)
  })

  it("only sends the OIDC bearer over https", () => {
    expect(DEPLOY_WORKFLOW).toContain("DEPLOY_URL must be an https URL")
    expect(DEPLOY_WORKFLOW).toMatch(/https:\/\/\*\)/)
  })

  it("rejects an image tag that could inject compose keys", () => {
    // Run the workflow's own validation step, not a copy of its pattern.
    const script = stepScript(DEPLOY_WORKFLOW, "Validate the image tag")
    const run = (tag: string) =>
      spawnSync("bash", ["-c", script], {
        encoding: "utf8",
        env: { ...process.env, IMAGE_TAG: tag },
      })

    for (const tag of ["3.2.2", "a".repeat(40), "sha-abc_1.2", "_x"]) {
      expect(run(tag).status, `${JSON.stringify(tag)} must pass`).toBe(0)
    }
    for (const tag of [
      "",
      "latest",
      "latest\n  privileged: true",
      "latest\n",
      "-x",
      ".x",
      "a b",
      "a:b",
      "x".repeat(129),
    ]) {
      expect(run(tag).status, `${JSON.stringify(tag)} must fail`).not.toBe(0)
    }
  })
})

describe("release workflow image modes", () => {
  it("can publish the images of an existing tag without creating a release", () => {
    expect(RELEASE_WORKFLOW).toContain("source_tag:")
    expect(RELEASE_WORKFLOW).toContain("image_only:")
    // Qualified as a tag: checkout prefers an origin/<ref> branch otherwise.
    expect(RELEASE_WORKFLOW).toContain(
      "ref: ${{ inputs.source_tag && format('refs/tags/{0}', inputs.source_tag) || github.ref }}",
    )
    expect(RELEASE_WORKFLOW).toContain("inputs.source_tag != ''")
    expect(RELEASE_WORKFLOW).toContain("inputs.image_only != true")
  })

  it("keeps the on-device model directory optional for the BFF image", () => {
    // The models are gitignored; a build without `stt:fetch` must still work.
    expect(BFF_DOCKERFILE).toContain("RUN mkdir -p apps/web/public/models")
    expect(BFF_DOCKERFILE.indexOf("RUN mkdir -p apps/web/public/models")).toBeLessThan(
      BFF_DOCKERFILE.indexOf("COPY --from=build --chown=node:node /repo/apps/web/public/models"),
    )
    // Same for an existing tag whose Dockerfile predates the mkdir: the
    // release workflow creates the directory in the checkout.
    expect(RELEASE_WORKFLOW).toContain("- run: mkdir -p apps/web/public/models")
    expect(RELEASE_WORKFLOW.indexOf("mkdir -p apps/web/public/models")).toBeLessThan(
      RELEASE_WORKFLOW.indexOf("docker/build-push-action"),
    )
  })
})
