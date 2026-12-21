import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

/**
 * The host-only `.env` bootstrap: header-mode preflight (owner identity plus
 * Caddy's measured webnet address), an existing file that is verified but
 * never rewritten, and the generated secrets. Split from
 * `remote-deploy.test.ts` to keep both files inside the length budget.
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")

const DIGEST = "$2b$12$spVi86mZhum2ngLrW8ZH7Om0ROPu20t.XaZYoEML6L42PCyOhQuQq"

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

describe("env bootstrap", { timeout: 60_000 }, () => {
  /** A fake `docker` whose `inspect` reports Caddy's webnet address. */
  function fakeDocker(ip = "172.18.0.7"): Record<string, string> {
    const bin = join(temp("openchat-bin-"), "bin")
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, "docker"), `#!/usr/bin/env bash\nprintf '%s\\n' '${ip}'\n`, {
      mode: 0o755,
    })
    return { PATH: `${bin}:${process.env.PATH ?? ""}` }
  }

  it("keeps an existing .env untouched and never reads the predecessor", () => {
    const stack = temp("openchat-env-")
    const file = join(stack, ".env")
    writeFileSync(file, "SENTINEL=1\n")
    const result = bash(
      [join(ROOT, "deploy", "remote", "env-bootstrap.sh"), "--stack-dir", stack, "--domain", "example.test"],
      "",
      { PREDECESSOR_ENV: join(stack, "absent.env") },
    )
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("kept")
    expect(readFileSync(file, "utf8")).toBe("SENTINEL=1\n")
  })

  it("refuses to write header mode without an admin id or a resolvable Caddy address", () => {
    const stack = temp("openchat-env-")
    const script = join(ROOT, "deploy", "remote", "env-bootstrap.sh")

    const noId = bash([script, "--stack-dir", stack, "--domain", "example.test"], "", fakeDocker())
    expect(noId.status).not.toBe(0)
    expect(noId.stderr).toContain("OPENCHAT_ADMIN_EXTERNAL_ID")
    expect(existsSync(join(stack, ".env"))).toBe(false)

    // docker answers, but with an empty address: never guess a trusted proxy.
    const noIp = bash([script, "--stack-dir", stack, "--domain", "example.test", "--admin-external-id", "uid-owner"], "", fakeDocker(""))
    expect(noIp.status).not.toBe(0)
    expect(noIp.stderr).toContain("cannot resolve")
    expect(existsSync(join(stack, ".env"))).toBe(false)
  })

  it("verifies an existing header .env instead of trusting it", () => {
    const stack = temp("openchat-env-")
    const file = join(stack, ".env")
    const script = join(ROOT, "deploy", "remote", "env-bootstrap.sh")
    const env = fakeDocker()
    writeFileSync(
      file,
      "AUTH_MODE=header\nOPENCHAT_ADMIN_EXTERNAL_ID=uid-owner\nAUTH_HEADER_TRUSTED_PROXY=172.18.0.7/32\n",
    )
    expect(bash([script, "--stack-dir", stack, "--domain", "example.test"], "", env).status).toBe(0)

    writeFileSync(file, "AUTH_MODE=header\nOPENCHAT_ADMIN_EXTERNAL_ID=\nAUTH_HEADER_TRUSTED_PROXY=172.18.0.7/32\n")
    const emptyId = bash([script, "--stack-dir", stack, "--domain", "example.test"], "", env)
    expect(emptyId.status).not.toBe(0)
    expect(emptyId.stderr).toContain("OPENCHAT_ADMIN_EXTERNAL_ID is empty")

    // Normalized like the BFF/Compose read: a trailing space, an inline
    // comment or CRLF is still header mode and must not skip verification.
    for (const mode of ["header ", "header # x", "header\r"]) {
      writeFileSync(
        file,
        `AUTH_MODE=${mode}\nOPENCHAT_ADMIN_EXTERNAL_ID=\nAUTH_HEADER_TRUSTED_PROXY=172.18.0.7/32\n`,
      )
      const sloppy = bash([script, "--stack-dir", stack, "--domain", "example.test"], "", env)
      expect(sloppy.status, mode).not.toBe(0)
      expect(sloppy.stderr, mode).toContain("OPENCHAT_ADMIN_EXTERNAL_ID is empty")
    }

    writeFileSync(file, "AUTH_MODE=header\nOPENCHAT_ADMIN_EXTERNAL_ID=uid-owner\nAUTH_HEADER_TRUSTED_PROXY=172.18.0.6/32\n")
    const wrongProxy = bash([script, "--stack-dir", stack, "--domain", "example.test"], "", env)
    expect(wrongProxy.status).not.toBe(0)
    expect(wrongProxy.stderr).toContain("does not match")
  })

  it("writes a 0600 file with generated Hans secrets and no predecessor carry-over", () => {
    const stack = temp("openchat-env-")
    const predecessor = join(stack, "predecessor.env")
    writeFileSync(predecessor, `AUTH_USER=owner\nAUTH_HASH=${DIGEST}\nSENTINEL_PRED_SECRET=carried\n`)
    const env = fakeDocker()

    const result = bash([
      join(ROOT, "deploy", "remote", "env-bootstrap.sh"),
      "--stack-dir", stack,
      "--predecessor-env", predecessor,
      "--domain", "example.test",
      "--admin-external-id", "uid-owner",
    ], "", env)
    expect(result.status, result.stderr).toBe(0)

    const file = join(stack, ".env")
    const text = readFileSync(file, "utf8")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(text).toContain("APP_ORIGIN=https://chat.example.test")
    expect(text).toContain("ARTIFACT_HOST_URL=https://artifacts.example.test")
    expect(text).toContain("TRUST_PROXY=1")
    expect(text).toContain("COOKIE_SECURE=1")
    expect(text).toContain("OPENCHAT_USER=owner")
    // Header mode is written with the owner's gate identity and Caddy's IP.
    expect(text).toContain("AUTH_MODE=header")
    expect(text).toContain("OPENCHAT_ADMIN_EXTERNAL_ID=uid-owner")
    expect(text).toContain("AUTH_HEADER_TRUSTED_PROXY=172.18.0.7/32")
    // The proxy provider has no OIDC end-session endpoint; the invalidation
    // flow is the measured logout target.
    expect(text).toContain(
      "AUTHENTIK_END_SESSION_URL=https://auth.all-the.rest/flows/-/default/invalidation/",
    )
    // Fresh plaintext credential; the predecessor bcrypt digest is not copied.
    expect(text).toMatch(/^OPENCHAT_PASSWORD=.{16,}$/m)
    expect(text).toMatch(/^OPENCHAT_PASSWORD_HASH=$/m)
    expect(text).not.toContain(DIGEST)
    // Four BFF/service tokens, six MCP bearer tokens and the Hans admin key.
    for (const key of ["ARTIFACT_INTERNAL_TOKEN", "MEMORY_INTERNAL_TOKEN", "DOCUMENTS_TOKEN", "DOCUMENTS_INTERNAL_TOKEN", "ARTIFACT_MCP_TOKEN", "MEMORY_MCP_TOKEN", "DOCUMENTS_MCP_TOKEN", "GMAIL_MCP_TOKEN", "CALENDAR_MCP_TOKEN", "EMAIL_MCP_TOKEN"]) {
      expect(text).toMatch(new RegExp(`^${key}=[0-9a-f]{64}$`, "m"))
    }
    expect(text).toMatch(/^HANS_ADMIN_PASSWORD=[0-9a-f]{32}$/m) // openssl rand -hex 16
    expect(text).toMatch(/^HANS_PASSWORD=.{16,}$/m)
    expect(text).toContain("HANS_USERNAME=hans")
    // No code origin on the Hans path, and no value leaves via stdout/stderr.
    expect(text).not.toContain("CODE_HOST_ORIGIN=")
    expect(result.stdout).not.toContain("spVi86")
    expect(result.stderr).not.toContain("spVi86")
    expect(result.stdout).not.toContain("carried")
    expect(result.stderr).not.toContain("carried")

    const before = readFileSync(file, "utf8")
    expect(
      bash([join(ROOT, "deploy", "remote", "env-bootstrap.sh"), "--stack-dir", stack, "--domain", "example.test"], "", env).status,
    ).toBe(0)
    expect(readFileSync(file, "utf8")).toBe(before)
  })
})
