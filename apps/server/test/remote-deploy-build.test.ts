import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { ROOT } from "./remote-deploy-fixtures"

/**
 * The deploy driver's build set and its disk hygiene (issue #44/#66/#97): on
 * the Hans path the six OpenChat images plus `stt` and the derived `hans`
 * image are built, and the shared BuildKit cache is trimmed after a swap.
 */

const DEPLOY_SH = join(ROOT, "deploy", "remote", "deploy.sh")

function dryRun(extra: string[] = []) {
  return spawnSync("/bin/bash", [DEPLOY_SH, "--dry-run", "--tag", "abc1234", ...extra], {
    encoding: "utf8",
  })
}

// Every case spawns the deploy driver: the 5 s default is tight under load.
describe("image build set", () => {
  it("builds the Hans-backed services and refuses the dind flag", () => {
    const plain = dryRun()
    const withDind = dryRun(["--with-dind"])

    expect(plain.status).toBe(0)
    expect(plain.stdout).toContain(
      "'build' 'bff' 'artifact-host' 'documents' 'artifact-tool' 'memory-tool' 'documents-tool' 'stt' 'hans'\n",
    )
    // The parked predecessor images are not built.
    for (const parked of ["opencode", "code-host", "toolbox", "dind"]) {
      expect(plain.stdout, `${parked} must not be built`).not.toContain(`'build' '${parked}'`)
    }
    // dind belongs to the predecessor; the driver rejects it as a usage error.
    expect(withDind.status).toBe(2)
    expect(withDind.stderr).toMatch(/--with-dind is not part of the Hans deploy/)
  }, 20_000)

  it("trims the shared build cache only after the swap succeeded", () => {
    const result = dryRun()

    expect(result.status).toBe(0)
    const swap = result.stdout.indexOf("deploy/swap.sh")
    const prune = result.stdout.indexOf("docker builder prune -f --keep-storage 4GB")
    expect(swap).toBeGreaterThan(-1)
    expect(prune).toBeGreaterThan(swap)
  }, 20_000)
})
