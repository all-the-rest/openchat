import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * Host guard (issue #36). Every case drives the real POSIX script with PATH
 * stubs for systemctl, df and install; nothing touches a container, /proc or
 * needs root.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const HOST = join(ROOT, "deploy", "host")
const ARTIFACTS = join(HOST, "artifact-usage.sh")
const INSTALL = join(HOST, "install.sh")

const SYSTEMCTL_STUB = `
printf 'CALL\\n' >> "$GUARD_LOG"
printf 'ARG[%s]\\n' "$@" >> "$GUARD_LOG"
exit 0
`

const INSTALL_STUB = `
printf 'CALL\\n' >> "$GUARD_LOG"
printf 'ARG[%s]\\n' "$@" >> "$GUARD_LOG"
exec /usr/bin/install "$@"
`

const DF_STUB = `
printf 'CALL\\n' >> "$GUARD_LOG"
printf 'ARG[%s]\\n' "$@" >> "$GUARD_LOG"
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
printf '/dev/loop0 2097152 1900000 197152 %s%% /artifacts\\n' "\${STUB_DF_PERCENT:-50}"
`

interface Fixture {
  root: string
  stack: string
  bin: string
  log: string
  env: Record<string, string>
}

const created: string[] = []

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-guard-"))
  created.push(dir)
  return dir
}

function stub(bin: string, name: string, body: string): void {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
}

/** The stack path contains a space on purpose: quoting is part of the contract. */
function fixture(): Fixture {
  const root = temp()
  const stack = join(root, "stack with space")
  const bin = join(root, "bin")
  mkdirSync(join(stack, "current"), { recursive: true })
  mkdirSync(join(stack, "disks", "artifacts"), { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(stack, "current", "compose.yaml"), "services: {}\n")
  writeFileSync(join(stack, ".env"), "OPENCHAT_PASSWORD=x\n")

  stub(bin, "systemctl", SYSTEMCTL_STUB)
  stub(bin, "install", INSTALL_STUB)
  stub(bin, "df", DF_STUB)

  const log = join(root, "guard.log")
  writeFileSync(log, "")
  const env = { PATH: `${bin}:${process.env.PATH ?? ""}`, GUARD_LOG: log }
  return { root, stack, bin, log, env }
}

function run(script: string, args: string[], env: Record<string, string>) {
  return spawnSync("/bin/sh", [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  })
}

/** Each docker/systemctl/install call as its argv, from the stub's ARG lines. */
function calls(log: string): string[][] {
  const out: string[][] = []
  for (const block of readFileSync(log, "utf8").split("CALL\n")) {
    const args = block
      .split("\n")
      .filter((line) => line.startsWith("ARG["))
      .map((line) => line.slice(4, -1))
    if (args.length > 0) out.push(args)
  }
  return out
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("artifact-usage.sh", { timeout: 30_000 }, () => {
  it("warns at 91 % and stays silent at 50 %", () => {
    const f = fixture()
    const high = run(ARTIFACTS, ["--stack-dir", f.stack], { ...f.env, STUB_DF_PERCENT: "91" })
    expect(high.status).toBe(0)
    expect(high.stdout).toContain("WARNING: artifacts disk 91% used")
    expect(high.stdout).toContain("no files were deleted")

    const low = run(ARTIFACTS, ["--stack-dir", f.stack], { ...f.env, STUB_DF_PERCENT: "50" })
    expect(low.status).toBe(0)
    expect(low.stdout).not.toContain("WARNING")
  })

  it("exits 0 when the artifacts disk is not mounted", () => {
    const f = fixture()
    rmSync(join(f.stack, "disks", "artifacts"), { recursive: true, force: true })
    const result = run(ARTIFACTS, ["--stack-dir", f.stack], f.env)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain("nothing to check")
  })
})

describe("install.sh", { timeout: 30_000 }, () => {
  it("installs scripts, renders units and enables the timers, then reverses it", () => {
    const f = fixture()
    const units = join(f.root, "units")
    const install = run(INSTALL, ["--stack-dir", f.stack, "--unit-dir", units], f.env)
    expect(install.status, install.stderr).toBe(0)

    for (const name of ["artifact-usage.sh"]) {
      const path = join(f.stack, "bin", name)
      expect(existsSync(path), name).toBe(true)
      expect(statSync(path).mode & 0o111).not.toBe(0)
    }
    for (const unit of [
      "openchat-artifact-usage.service",
      "openchat-artifact-usage.timer",
    ]) {
      const text = readFileSync(join(units, unit), "utf8")
      expect(text, unit).not.toContain("@STACK_DIR@")
      if (text.includes("/bin/")) expect(text).toContain(f.stack)
    }

    const enabled = calls(f.log).filter((args) => args[0] === "enable")
    expect(enabled.map((args) => args[2])).toEqual(["openchat-artifact-usage.timer"])

    const remove = run(INSTALL, ["--stack-dir", f.stack, "--unit-dir", units, "--uninstall"], f.env)
    expect(remove.status, remove.stderr).toBe(0)
    expect(remove.stdout).toContain("kept on purpose")
    expect(existsSync(join(f.stack, "bin", "artifact-usage.sh"))).toBe(false)
    expect(existsSync(join(units, "openchat-artifact-usage.timer"))).toBe(false)
    const disabled = calls(f.log).filter((args) => args[0] === "disable")
    expect(disabled).toHaveLength(1)
  })

  it("--dry-run changes nothing", () => {
    const f = fixture()
    const units = join(f.root, "units")
    const result = run(
      INSTALL,
      ["--stack-dir", f.stack, "--unit-dir", units, "--dry-run"],
      f.env,
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toContain("would: install")
    expect(existsSync(join(f.stack, "bin"))).toBe(false)
    expect(existsSync(units)).toBe(false)
    expect(calls(f.log)).toEqual([])
  })
})

describe("units and documentation", () => {
  it("keeps the guards independent of docker.service and free of OnFailure handlers", () => {
    for (const name of ["openchat-artifact-usage.service"]) {
      const text = readFileSync(join(HOST, name), "utf8")
      expect(text, name).not.toMatch(/^(After|Before|Requires|Wants|BindsTo)=.*docker\.service/m)
      expect(text, name).not.toMatch(/^OnFailure=/m)
    }
  })

  it("documents the artifact guard and the unproven parts", () => {
    const text = readFileSync(join(ROOT, "docs", "implementation", "14-deployment.md"), "utf8")
    expect(text).toContain("deploy/host/")
    expect(text).toContain("artifact-usage.sh")
    expect(text).toContain("alert-only")
    expect(text.toLowerCase()).toContain("unproven")
  })
})
