import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The size-capped disk images of the remote deploy. Split from
 * remote-deploy.test.ts so both files stay inside the file-length budget.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const DISKS = join(ROOT, "deploy", "remote", "mount-disks.sh")

const created: string[] = []
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  created.push(dir)
  return dir
}

function bash(args: string[], input = "", env: Record<string, string> = {}) {
  return spawnSync("bash", args, {
    encoding: "utf8",
    input,
    env: { ...process.env, ...env },
  })
}

/**
 * A `df` that always reports 1 TiB free. The script's space check must not
 * depend on the machine running the test: a loaded or small host would fail a
 * dry run that only proves the plan.
 */
function roomyDisk(stack: string): Record<string, string> {
  const bin = join(stack, "bin")
  mkdirSync(bin, { recursive: true })
  writeFileSync(
    join(bin, "df"),
    "#!/bin/sh\necho 'Filesystem 1024-blocks Used Available Capacity Mounted on'\necho 'fake 1073741824 1 1073741823 1% /'\n",
    { mode: 0o755 },
  )
  return { PATH: `${bin}:${process.env.PATH ?? ""}` }
}

describe("size-capped disks", { timeout: 60_000 }, () => {
  it("prints the 2/4/1/2 GiB plan, the temp images and the ownership step", () => {
    const stack = temp("openchat-disks-")
    const result = bash([DISKS, "--stack-dir", stack, "--dry-run"], "", roomyDisk(stack))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("would: truncate -s 2G") // artifacts + hans-data
    expect(result.stdout).toContain("would: truncate -s 4G") // workspace
    expect(result.stdout).toContain("would: truncate -s 1G") // memory
    expect(result.stdout).toContain("artifacts.img.tmp")
    expect(result.stdout).toContain("memory.img.tmp")
    expect(result.stdout).toContain("hans-data.img.tmp")
    expect(result.stdout).toContain("would: mkfs.ext4 -F -q")
    expect(result.stdout).toContain("would: chown 1000:1000")
    expect(result.stdout).toContain("would: chmod 700")
    expect(result.stdout).toContain(".openchat-disk")
    // No dind or opencode-data image on the Hans first-deploy path.
    expect(result.stdout).not.toContain("dind.img")
    expect(result.stdout).not.toContain("opencode-data.img")
    expect(existsSync(join(stack, "disks", "artifacts.img"))).toBe(false)
    expect(existsSync(join(stack, "disks", "artifacts.img.tmp"))).toBe(false)
    expect(result.stdout).toContain("10.0 GiB reserve")
  })

  it("reads the recorded layout on a later run and refuses a busy unmount", () => {
    const stack = temp("openchat-disks-")
    mkdirSync(join(stack, "disks"), { recursive: true })
    writeFileSync(join(stack, "disks", "layout"), "artifacts=3G\nworkspace=4G\nmemory=1G\nhans-data=2G\nreserve=10G\n")
    const result = bash([DISKS, "--stack-dir", stack, "--dry-run"], "", roomyDisk(stack))
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("would: truncate -s 3G")

    const script = readFileSync(DISKS, "utf8")
    expect(script).toContain("compose_running")
    expect(script).toContain("stop it before --umount")
  })
})
