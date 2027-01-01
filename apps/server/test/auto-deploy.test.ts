import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Serial automatic production rollout (issue #220):
 *   CI green on main -> images.yml publishes one immutable :<sha> tag for
 *   every service -> auto-deploy.yml reads that exact tag and dispatches
 *   deploy.yml (workflow_dispatch) -> OIDC POST to the deploy-agent.
 *
 * Static and shell-step checks only: no GitHub API call, Docker daemon or
 * deploy-agent is reached from the test suite.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const read = (...parts: string[]) => readFileSync(join(ROOT, ...parts), "utf8")

const CI_WORKFLOW = read(".github", "workflows", "ci.yml")
const IMAGES_WORKFLOW = read(".github", "workflows", "images.yml")
const AUTO_DEPLOY_WORKFLOW = read(".github", "workflows", "auto-deploy.yml")
const DEPLOY_WORKFLOW = read(".github", "workflows", "deploy.yml")
const RELEASE_WORKFLOW = read(".github", "workflows", "release.yml")
const PRODUCTION = read("deploy", "compose.yaml")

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

function matrixImages(workflow: string): string[] {
  return [...workflow.matchAll(/^ +- image: (\S+)$/gm)].map((match) => match[1] ?? "")
}

function matrixDockerfiles(workflow: string): string[] {
  return [...workflow.matchAll(/^ +dockerfile: (\S+)$/gm)].map((match) => match[1] ?? "")
}

describe("CI -> images serial gate", () => {
  it("triggers image publishing only from a completed green CI run on main", () => {
    expect(CI_WORKFLOW).toMatch(/^ {2}fast:/m)
    expect(IMAGES_WORKFLOW).toMatch(/^on:\n {2}workflow_run:/m)
    expect(IMAGES_WORKFLOW).toContain('workflows: ["CI"]')
    expect(IMAGES_WORKFLOW).toContain("types: [completed]")
    expect(IMAGES_WORKFLOW).toContain("branches: [main]")
    expect(IMAGES_WORKFLOW).not.toMatch(/^ {2}push:/m)
    expect(IMAGES_WORKFLOW).toContain("github.event.workflow_run.conclusion == 'success'")
    expect(IMAGES_WORKFLOW).toContain("github.event.workflow_run.event == 'push'")
    expect(IMAGES_WORKFLOW).toContain("github.event.workflow_run.head_branch == 'main'")
    expect(IMAGES_WORKFLOW).toContain("github.repository == 'all-the-rest/openchat'")
  })

  it("checks out the exact CI commit and carries that tag in its run name", () => {
    expect(IMAGES_WORKFLOW).toMatch(/^run-name: images:\$\{\{ github\.event\.workflow_run\.head_sha \}\}/m)
    expect(IMAGES_WORKFLOW).toContain("IMAGE_TAG: ${{ github.event.workflow_run.head_sha }}")
    expect(IMAGES_WORKFLOW).toContain("ref: ${{ github.event.workflow_run.head_sha }}")
    // The checkout must precede the build, not fall back to the default branch tip.
    expect(IMAGES_WORKFLOW.indexOf("ref: ${{ github.event.workflow_run.head_sha }}")).toBeLessThan(
      IMAGES_WORKFLOW.indexOf("docker/build-push-action"),
    )
    const script = stepScript(IMAGES_WORKFLOW, "Validate the published commit tag")
    const run = (tag: string) =>
      spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, TAG: tag } })
    expect(run("a".repeat(40)).status).toBe(0)
    for (const bad of ["", "latest", "a".repeat(39), "a".repeat(40) + "\n", "z".repeat(40)]) {
      expect(run(bad).status, `${JSON.stringify(bad)} must be rejected`).not.toBe(0)
    }
  })

  it("publishes exactly the services the production stack pulls, with immutable sha tags only", () => {
    const matrix = matrixImages(IMAGES_WORKFLOW)
    expect(matrix.sort()).toEqual(matrixImages(RELEASE_WORKFLOW).sort())
    expect(matrixDockerfiles(IMAGES_WORKFLOW).sort()).toEqual(
      matrixDockerfiles(RELEASE_WORKFLOW).sort(),
    )
    const productionImages = [
      ...PRODUCTION.matchAll(
        /image: ghcr\.io\/all-the-rest\/openchat\/([A-Za-z0-9_-]+):\$\{DEPLOY_IMAGE_TAG/g,
      ),
    ].map((match) => match[1] ?? "")
    expect(new Set(productionImages).size).toBe(11)
    expect(matrix.sort()).toEqual([...productionImages].sort())

    expect(IMAGES_WORKFLOW).toContain("PLATFORMS: linux/amd64")
    expect(IMAGES_WORKFLOW).toContain("platforms: ${{ env.PLATFORMS }}")
    expect(IMAGES_WORKFLOW).toContain("push: true")
    expect(IMAGES_WORKFLOW).toContain(
      "tags: ${{ env.IMAGE_PREFIX }}/${{ matrix.image }}:${{ env.IMAGE_TAG }}",
    )
    // No mutable :latest from the automatic chain; that belongs to releases.
    expect(
      IMAGES_WORKFLOW.split("\n")
        .filter((line) => /^\s+tags:/.test(line))
        .join("\n"),
    ).not.toContain(":latest")
    expect(IMAGES_WORKFLOW).toContain("provenance: true")
    expect(IMAGES_WORKFLOW).toContain("sbom: true")

    for (const ref of [...IMAGES_WORKFLOW.matchAll(/uses: (\S+)/g)].map((match) => match[1] ?? "")) {
      expect(ref, `${ref} must be pinned to a commit SHA`).toMatch(/@[0-9a-f]{40}$/)
    }
  })
})

describe("images -> deploy serial gate", () => {
  it("waits for a successful images run and never mints an OIDC token itself", () => {
    expect(AUTO_DEPLOY_WORKFLOW).toMatch(/^on:\n {2}workflow_run:/m)
    expect(AUTO_DEPLOY_WORKFLOW).toContain('workflows: ["Publish images"]')
    expect(AUTO_DEPLOY_WORKFLOW).toContain("types: [completed]")
    expect(AUTO_DEPLOY_WORKFLOW).toContain("branches: [main]")
    expect(AUTO_DEPLOY_WORKFLOW).not.toMatch(/^ {2}push:/m)
    expect(AUTO_DEPLOY_WORKFLOW).toContain("github.event.workflow_run.conclusion == 'success'")
    expect(AUTO_DEPLOY_WORKFLOW).toContain("permissions:\n  actions: write\n  contents: read")
    expect(AUTO_DEPLOY_WORKFLOW).not.toContain("id-token")
    expect(AUTO_DEPLOY_WORKFLOW).not.toContain("/v1/deploy")
    expect(AUTO_DEPLOY_WORKFLOW).not.toContain("secrets.")
  })

  it("reads the exact published tag from the images run name, not the second hop's head_sha", () => {
    expect(AUTO_DEPLOY_WORKFLOW).toContain("github.event.workflow_run.display_title")
    expect(AUTO_DEPLOY_WORKFLOW).not.toContain("workflow_run.head_sha")
    const script = stepScript(AUTO_DEPLOY_WORKFLOW, "Read the published tag")
    const dir = mkdtempSync(join(tmpdir(), "openchat-tag-"))
    try {
      const envFile = join(dir, "github_env")
      const sha = "a".repeat(40)
      const run = (title: string) => {
        writeFileSync(envFile, "")
        return {
          status: spawnSync("bash", ["-c", script], {
            encoding: "utf8",
            env: { ...process.env, DISPLAY_TITLE: title, GITHUB_ENV: envFile },
          }).status,
          env: readFileSync(envFile, "utf8"),
        }
      }
      expect(run(`images:${sha}`)).toEqual({ status: 0, env: `TAG=${sha}\n` })
      for (const bad of ["Deploy", "images:", `images:${sha}\nprivileged: true`, "images:latest"]) {
        expect(run(bad).status, `${JSON.stringify(bad)} must be rejected`).not.toBe(0)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("skips stale tags when main advanced and dispatches deploy.yml with the exact tag", () => {
    expect(AUTO_DEPLOY_WORKFLOW).toContain('gh api "repos/$GITHUB_REPOSITORY/commits/main"')
    expect(AUTO_DEPLOY_WORKFLOW).toContain('gh workflow run deploy.yml --repo "$GITHUB_REPOSITORY"')
    expect(AUTO_DEPLOY_WORKFLOW).toContain('-f image_tag="$TAG"')
    expect(AUTO_DEPLOY_WORKFLOW).toContain('-f expected_sha="$TAG"')
    expect(AUTO_DEPLOY_WORKFLOW).toContain("if: steps.fresh.outputs.current == 'true'")

    expect(DEPLOY_WORKFLOW).toContain("required: true")
    expect(DEPLOY_WORKFLOW).toContain("EXPECTED_SHA: ${{ inputs.expected_sha }}")
    expect(DEPLOY_WORKFLOW).toContain("main_sha=\"$(gh api \"repos/$GITHUB_REPOSITORY/commits/main\"")
    expect(DEPLOY_WORKFLOW).not.toMatch(/^ {2}push:/m)
  })
})
