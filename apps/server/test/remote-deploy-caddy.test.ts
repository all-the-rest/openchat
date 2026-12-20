import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { CADDY_SH, RENDER_SH, ROOT, cleanupTemp, run, stub, temp } from "./remote-deploy-fixtures"

/**
 * Findings 3 and 7: `caddy.sh` must validate a staged fragment + candidate
 * Caddyfile before either live file moves, and the backup path it prints must
 * exist. A fake `docker` runs the inner shell against a temp `/etc/caddy`, and a
 * fake `caddy` records the validate call (and can fail on demand).
 */

const DOCKER_STUB = `
cmd=$1; shift
case "$cmd" in
  inspect) printf 'true\\n' ;;
  exec)
    while [ "\${1:-}" = "-i" ] || [ "\${1:-}" = "-t" ]; do shift; done
    shift
    if [ "\${1:-}" = "sh" ] && [ "\${2:-}" = "-c" ]; then
      script=\${3//\\/etc\\/caddy/$FAKE_ROOT/etc/caddy}
      exec sh -c "$script"
    fi
    joined="$*"
    joined=\${joined//\\/etc\\/caddy/$FAKE_ROOT/etc/caddy}
    exec sh -c "$joined"
    ;;
esac
exit 0
`

const CADDY_STUB = `
printf '%s\\n' "$*" >> "$CADDY_LOG"
if [ "$1" = "validate" ]; then
  if [ -f "$FAKE_ROOT/etc/caddy/openchat.caddy" ]; then
    printf 'live-fragment=yes\\n' >> "$CADDY_LOG"
  else
    printf 'live-fragment=no\\n' >> "$CADDY_LOG"
  fi
  if [ -n "\${STUB_CADDY_INVALID:-}" ]; then
    printf 'Error: unrecognized response matcher not\\n' >&2
    exit 1
  fi
fi
if [ "$1" = "reload" ] && [ -n "\${STUB_CADDY_RELOAD_FAIL:-}" ] && [ ! -f "$FAKE_ROOT/reload-failed" ]; then
  : > "$FAKE_ROOT/reload-failed"
  printf 'Error: sending configuration to instance: context canceled\\n' >&2
  exit 1
fi
exit 0
`

interface Fixture {
  root: string
  etc: string
  caddyfile: string
  caddyLog: string
  env: Record<string, string>
}

function fixture(): Fixture {
  const root = temp("openchat-caddy-")
  const etc = join(root, "etc", "caddy")
  const bin = join(root, "bin")
  mkdirSync(etc, { recursive: true })
  mkdirSync(bin)
  const caddyfile = 'example.com {\n\trespond "host site"\n}\n'
  writeFileSync(join(etc, "Caddyfile"), caddyfile)
  stub(bin, "docker", DOCKER_STUB)
  stub(bin, "caddy", CADDY_STUB)
  const caddyLog = join(root, "caddy.log")
  writeFileSync(caddyLog, "")
  return {
    root,
    etc,
    caddyfile,
    caddyLog,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      FAKE_ROOT: root,
      DOCKER_LOG: join(root, "docker.log"),
      CADDY_LOG: caddyLog,
    },
  }
}

function install(test: Fixture, name = "fragment"): string {
  const fragment = join(test.root, name)
  writeFileSync(fragment, "chat.example.test {\n\trespond ok\n}\n")
  return fragment
}

/** A fragment carrying the marked gate block, as the renderer emits it. */
function gatedFragment(test: Fixture, name = "gated"): string {
  const fragment = join(test.root, name)
  writeFileSync(
    fragment,
    [
      "chat.example.test {",
      "\troute {",
      "\t\t# openchat-gate:begin",
      "\t\trequest_header -X-Authentik-Uid",
      "\t\tforward_auth @gate_exempt authentik:9000 {",
      "\t\t\turi /outpost.goauthentik.io/auth/caddy",
      "\t\t}",
      "\t\t# openchat-gate:end",
      "\t\thandle {",
      "\t\t\trespond ok",
      "\t\t}",
      "\t}",
      "}",
      "",
    ].join("\n"),
  )
  return fragment
}

afterEach(cleanupTemp)

describe("render-caddy.sh follows AUTH_MODE", () => {
  const FRAGMENT = join(ROOT, "deploy", "remote", "Caddyfile.openchat")

  function render(env: string): ReturnType<typeof run> {
    const dir = temp("openchat-render-")
    const file = join(dir, ".env")
    writeFileSync(file, env)
    return run(RENDER_SH, [
      "--fragment",
      FRAGMENT,
      "--domain",
      "example.test",
      "--env-file",
      file,
    ])
  }

  it("keeps the gate for header mode", () => {
    const result = render("AUTH_MODE=header\n")
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("forward_auth @gate_exempt authentik:9000")
    expect(result.stdout).toContain("request_header -X-Authentik-Uid")
    expect(result.stdout).toContain("chat.example.test")
    expect(result.stdout).toContain("artifacts.example.test")
    expect(result.stdout).not.toContain("__OPENCHAT_DOMAIN__")
  })

  it("renders the gate out for session, basic and an absent mode", () => {
    for (const env of ["AUTH_MODE=session\n", "AUTH_MODE=basic\n", "OPENCHAT_PASSWORD=x\n"]) {
      const result = render(env)
      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).not.toMatch(/^\s*forward_auth\b/m)
      expect(result.stdout).not.toMatch(/^\s*request_header\b/m)
      expect(result.stdout).toContain("handle /api/events*")
      expect(result.stdout).toContain("artifacts.example.test")
    }
  })

  it("normalizes AUTH_MODE exactly like the BFF and Compose before deciding", () => {
    // [env line(s), gate kept?]. The BFF trims (env-parse read()), Compose drops
    // an inline comment after whitespace and CRLF; an empty/absent value is the
    // BFF's session default. Unknown values keep the gate (fail closed).
    const cases: Array<[string, boolean]> = [
      ["AUTH_MODE=header\n", true],
      ["AUTH_MODE=header \n", true],
      ["AUTH_MODE=header # x\n", true],
      ["AUTH_MODE=header\r\n", true],
      ['AUTH_MODE="header"\n', true],
      ["AUTH_MODE=header\nAUTH_MODE=session\n", false], // last assignment wins
      ["AUTH_MODE=foo\n", true], // unknown: the BFF refuses to boot; keep the gate
      ["AUTH_MODE=session\n", false],
      ["AUTH_MODE=session # x\n", false],
      ["AUTH_MODE=basic\n", false],
      ['AUTH_MODE="session"\n', false],
      ["AUTH_MODE=\n", false], // BFF default is session
      ["OPENCHAT_PASSWORD=x\n", false], // absent: BFF default is session
    ]
    for (const [env, gated] of cases) {
      const result = render(env)
      expect(result.status, `${JSON.stringify(env)}: ${result.stderr}`).toBe(0)
      expect(/^\s*forward_auth\b/m.test(result.stdout), JSON.stringify(env)).toBe(gated)
    }
  })

  it("refuses to strip a fragment without the gate markers", () => {
    const dir = temp("openchat-render-")
    const fragment = join(dir, "fragment")
    writeFileSync(fragment, "chat.example.test {\n\trespond ok\n}\n")
    const result = run(RENDER_SH, ["--fragment", fragment, "--domain", "example.test"])
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("openchat-gate markers")
  })
})

describe("caddy.sh stages before it moves", { timeout: 30_000 }, () => {
  it("installs, validates the staged pair, keeps a backup and prints its path", () => {
    const test = fixture()
    const fragment = install(test)

    const result = run(CADDY_SH, ["--container", "caddy", "--fragment", fragment], test.env)
    expect(result.status, result.stderr).toBe(0)

    const live = readFileSync(join(test.etc, "Caddyfile"), "utf8")
    expect(live).toContain("import openchat.caddy")
    expect(readFileSync(join(test.etc, "openchat.caddy"), "utf8")).toBe(readFileSync(fragment, "utf8"))
    expect(readFileSync(join(test.etc, "Caddyfile.openchat.bak"), "utf8")).toBe(test.caddyfile)
    expect(result.stdout).toContain("/etc/caddy/Caddyfile.openchat.bak")
    expect(() => statSync(join(test.etc, ".openchat-stage"))).toThrow()

    const log = readFileSync(test.caddyLog, "utf8")
    expect(log).toMatch(/\.openchat-stage\/Caddyfile --adapter caddyfile/)
    // On a first install the live fragment does not exist at validate time.
    expect(log).toContain("live-fragment=no")
  })

  it("leaves both live files byte-identical when validation fails", () => {
    const test = fixture()
    expect(run(CADDY_SH, ["--fragment", install(test)], test.env).status).toBe(0)

    const before = {
      caddyfile: readFileSync(join(test.etc, "Caddyfile")),
      fragment: readFileSync(join(test.etc, "openchat.caddy")),
    }
    const broken = join(test.root, "broken")
    writeFileSync(broken, "chat.example.test { BROKEN }\n")

    const result = run(CADDY_SH, ["--fragment", broken], { ...test.env, STUB_CADDY_INVALID: "1" })
    expect(result.status).not.toBe(0)
    expect(readFileSync(join(test.etc, "Caddyfile"))).toEqual(before.caddyfile)
    expect(readFileSync(join(test.etc, "openchat.caddy"))).toEqual(before.fragment)
    expect(existsSync(join(test.etc, ".openchat-stage"))).toBe(false)
  })

  it("removes the import and fragment only after a successful validation", () => {
    const test = fixture()
    expect(run(CADDY_SH, ["--fragment", install(test)], test.env).status).toBe(0)

    const before = {
      caddyfile: readFileSync(join(test.etc, "Caddyfile")),
      fragment: readFileSync(join(test.etc, "openchat.caddy")),
    }
    const failed = run(CADDY_SH, ["--remove"], { ...test.env, STUB_CADDY_INVALID: "1" })
    expect(failed.status).not.toBe(0)
    expect(readFileSync(join(test.etc, "Caddyfile"))).toEqual(before.caddyfile)
    expect(readFileSync(join(test.etc, "openchat.caddy"))).toEqual(before.fragment)

    expect(run(CADDY_SH, ["--remove"], test.env).status).toBe(0)
    expect(readFileSync(join(test.etc, "Caddyfile"), "utf8")).not.toContain("import openchat.caddy")
    expect(existsSync(join(test.etc, "openchat.caddy"))).toBe(false)
    // The backup is the pre-install file and survives a removal.
    expect(readFileSync(join(test.etc, "Caddyfile.openchat.bak"), "utf8")).toBe(test.caddyfile)
  })

  it("keeps the first backup and prints it once", () => {
    const test = fixture()
    const first = run(CADDY_SH, ["--fragment", install(test)], test.env)
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toContain("/etc/caddy/Caddyfile.openchat.bak")

    // A second install must not overwrite the pre-install file with the
    // already-importing one, and must not claim a new backup.
    const second = run(CADDY_SH, ["--fragment", install(test, "fragment2")], test.env)
    expect(second.status, second.stderr).toBe(0)
    expect(second.stdout).not.toContain("pre-install Caddyfile kept")
    expect(readFileSync(join(test.etc, "Caddyfile.openchat.bak"), "utf8")).toBe(test.caddyfile)
  })

  it("rolls the install back to the previous pair when the reload fails", () => {
    const test = fixture()
    expect(run(CADDY_SH, ["--fragment", install(test)], test.env).status).toBe(0)
    const before = {
      caddyfile: readFileSync(join(test.etc, "Caddyfile")),
      fragment: readFileSync(join(test.etc, "openchat.caddy")),
    }
    writeFileSync(test.caddyLog, "")

    const failed = run(CADDY_SH, ["--fragment", install(test, "fragment2")], {
      ...test.env,
      STUB_CADDY_RELOAD_FAIL: "1",
    })
    expect(failed.status).not.toBe(0)
    expect(failed.stderr).toContain("restored the previous Caddyfile and fragment")
    expect(readFileSync(join(test.etc, "Caddyfile"))).toEqual(before.caddyfile)
    expect(readFileSync(join(test.etc, "openchat.caddy"))).toEqual(before.fragment)
    expect(existsSync(join(test.etc, ".openchat-stage"))).toBe(false)
    // The failed reload and the rollback reload both ran; nothing else moved.
    const reloads = readFileSync(test.caddyLog, "utf8").match(/^reload /gm) ?? []
    expect(reloads).toHaveLength(2)
  })

  it("restores the pair when a removal reload fails", () => {
    const test = fixture()
    expect(run(CADDY_SH, ["--fragment", install(test)], test.env).status).toBe(0)
    const before = {
      caddyfile: readFileSync(join(test.etc, "Caddyfile")),
      fragment: readFileSync(join(test.etc, "openchat.caddy")),
    }
    writeFileSync(test.caddyLog, "")

    const failed = run(CADDY_SH, ["--remove"], { ...test.env, STUB_CADDY_RELOAD_FAIL: "1" })
    expect(failed.status).not.toBe(0)
    expect(failed.stderr).toContain("restored the previous Caddyfile and fragment")
    expect(readFileSync(join(test.etc, "Caddyfile"))).toEqual(before.caddyfile)
    expect(readFileSync(join(test.etc, "openchat.caddy"))).toEqual(before.fragment)
  })

  it("installs without the gate on --no-gate and keeps the handlers", () => {
    const test = fixture()
    const fragment = gatedFragment(test)

    const result = run(CADDY_SH, ["--fragment", fragment, "--no-gate"], test.env)
    expect(result.status, result.stderr).toBe(0)
    const live = readFileSync(join(test.etc, "openchat.caddy"), "utf8")
    expect(live).not.toContain("forward_auth")
    expect(live).not.toContain("request_header")
    expect(live).toContain("handle {")
    expect(live).toContain("respond ok")
  })

  it("refuses --no-gate while the stack still selects header mode", () => {
    // Removing the gate while the BFF trusts the identity header would let
    // anyone forge it; the documented rollback is session first, then no-gate.
    const test = fixture()
    const fragment = gatedFragment(test)
    const env = join(test.root, ".env")
    writeFileSync(env, "AUTH_MODE=header\n")

    const refused = run(
      CADDY_SH,
      ["--fragment", fragment, "--no-gate", "--env-file", env],
      test.env,
    )
    expect(refused.status).not.toBe(0)
    expect(refused.stderr).toContain("AUTH_MODE=header")
    expect(refused.stderr).toContain("session")
    // Refused before anything was staged or moved.
    expect(existsSync(join(test.etc, "openchat.caddy"))).toBe(false)

    // The same file with an inline comment or CRLF is still header mode.
    for (const mode of ["header # x\n", "header\r\n"]) {
      writeFileSync(env, `AUTH_MODE=${mode}`)
      const sloppy = run(
        CADDY_SH,
        ["--fragment", fragment, "--no-gate", "--env-file", env],
        test.env,
      )
      expect(sloppy.status, mode).not.toBe(0)
      expect(sloppy.stderr, mode).toContain("AUTH_MODE=header")
    }

    writeFileSync(env, "AUTH_MODE=session\n")
    const allowed = run(
      CADDY_SH,
      ["--fragment", fragment, "--no-gate", "--env-file", env],
      test.env,
    )
    expect(allowed.status, allowed.stderr).toBe(0)
  })

  it("refuses --no-gate without markers or together with --remove", () => {
    const test = fixture()
    const noMarkers = run(
      CADDY_SH,
      ["--fragment", install(test), "--no-gate"],
      test.env,
    )
    expect(noMarkers.status).not.toBe(0)
    expect(noMarkers.stderr).toContain("openchat-gate markers")

    const remove = run(CADDY_SH, ["--remove", "--no-gate"], test.env)
    expect(remove.status).not.toBe(0)
    expect(remove.stderr).toContain("only meaningful with --install")
  })

  it("prints validate before moving in a dry run", () => {
    const test = fixture()
    const fragment = install(test)
    const result = run(CADDY_SH, ["--dry-run", "--fragment", fragment], test.env)
    expect(result.status).toBe(0)
    expect(result.stdout.indexOf("caddy validate")).toBeLessThan(result.stdout.indexOf("move"))
    expect(result.stdout).toContain("Caddyfile.openchat.bak")
  })
})
