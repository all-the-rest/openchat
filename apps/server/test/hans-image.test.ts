import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * Static invariants of the derived Hans deployment image (issue #97): the
 * base pin is equal in every file that names it, the sandbox toolset is a
 * fully locked pip closure with the direct intent kept visible, the runtime
 * contract stays inherited from the pinned base, and everything the sandbox
 * must find is installed under /usr/local (first PATH entries) or the system
 * dist-packages. Text-level only: it cannot prove a build or a sandbox run
 * (the build was checked by hand, see docs/implementation/38).
 */

const ROOT = resolve(import.meta.dirname, "..", "..", "..")
const COMPOSE = readFileSync(join(ROOT, "compose.hans.yaml"), "utf8")
const DOCKERFILE = readFileSync(join(ROOT, "deploy/hans/Dockerfile"), "utf8")
const CONSTRAINTS = readFileSync(join(ROOT, "deploy/hans/constraints.txt"), "utf8")
const LOCK = readFileSync(join(ROOT, "deploy/hans/requirements.lock"), "utf8")
const DOC = readFileSync(join(ROOT, "docs/implementation/38-hans-deployment.md"), "utf8")
const DOC37 = readFileSync(join(ROOT, "docs/implementation/37-hans-backend.md"), "utf8")
const ENV_TEMPLATE = readFileSync(join(ROOT, "deploy/env.example"), "utf8")
const ROOT_ENV_TEMPLATE = readFileSync(join(ROOT, ".env.example"), "utf8")

const PIN = "ghcr.io/all-the-rest/hans:0.21.1-backend@sha256:478421b9619f1c553e4fa2cee41557cee1143d2215dc834140a615947cf1c40a"
/** Extract the tag/version from the pinned image reference; bump tag and digest together. */
const VERSION = PIN.replace(/-backend@sha256:[0-9a-f]+$/, "").split(":")[1]

function literal(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
}

/** Lock lines without comments/blank lines or hash continuations. */
function lockEntries(): string[] {
  return LOCK.split("\n")
    .filter((line) => {
      const trimmed = line.trim()
      return trimmed !== "" && !line.startsWith("#") && !trimmed.startsWith("--hash=")
    })
    .map((line) => line.replace(/\s*\\$/, ""))
}

function normalize(entry: string): string {
  const [name, version] = entry.split("==")
  return `${(name ?? "").toLowerCase()}==${version ?? ""}`
}

describe("derived Hans image (issue #97)", () => {
  it("keeps the base pin equal in every file that names it", () => {
    expect(COMPOSE).toContain(`HANS_BASE_IMAGE: \${HANS_IMAGE:-${PIN}}`)
    expect(DOCKERFILE).toMatch(new RegExp(`^ARG HANS_BASE_IMAGE=${literal(PIN).source}$`, "m"))
    expect(DOCKERFILE).toMatch(/^FROM \$\{HANS_BASE_IMAGE\}$/m)
    expect(DOCKERFILE).not.toMatch(/^FROM \S*latest/m)
    // Narrative places: the runbook, the adapter doc and both env templates.
    expect(DOC).toContain(PIN)
    expect(DOC37).toContain(`Hans **v${VERSION}**`)
    expect(ENV_TEMPLATE).toContain(PIN)
    expect(ROOT_ENV_TEMPLATE).toContain(PIN)
  })

  it("keeps the direct pins visible and installs the locked closure", () => {
    // Direct intent: the packages (and only the extras) the shell is promised.
    for (const pkg of ["markitdown", "python-docx", "openpyxl", "pypdf", "Pillow"]) {
      expect(CONSTRAINTS, pkg).toMatch(new RegExp(`^${pkg}(\\[[a-z,]+\\])?==\\d+\\.\\d+`, "m"))
    }
    // xlsx is deliberately not an extra: openpyxl is installed directly and
    // the xlsx extra pulls pandas (magika already brings onnxruntime/numpy).
    expect(CONSTRAINTS).toContain("markitdown[docx,pptx,pdf]==0.1.10")
    expect(CONSTRAINTS).not.toMatch(/markitdown\[[^\]]*xlsx/)

    // The lock is the complete, exact closure installed with --no-deps.
    const entries = lockEntries()
    expect(entries.length).toBeGreaterThan(20)
    for (const entry of entries) {
      expect(entry, "every lock entry is an exact pin").toMatch(/^[A-Za-z0-9_.-]+==\d/)
    }
    const names = entries.map((entry) => (entry.split("==")[0] ?? "").toLowerCase())
    expect(new Set(names).size, "no duplicate distributions").toBe(names.length)
    // Every direct pin appears in the lock at the same version.
    for (const line of CONSTRAINTS.split("\n")) {
      if (line.trim() === "" || line.startsWith("#")) continue
      const direct = line.replace(/\[[^\]]*\]/, "")
      expect(entries.map(normalize), direct).toContain(normalize(direct))
    }

    expect(DOCKERFILE).toContain("COPY deploy/hans/requirements.lock")
    expect(DOCKERFILE).toContain("-r /tmp/requirements.lock")
    expect(DOCKERFILE).toContain("--no-deps")
    expect(DOCKERFILE).not.toContain("-c /tmp/constraints.txt")
    expect(DOCKERFILE).toContain("python3-pip")
    expect(DOCKERFILE).toContain("--no-install-recommends")
    // Accepted gaps are stated, not silently absent.
    expect(LOCK).toContain("apt packages")
    expect(LOCK).toContain("digest")
  })

  it("makes python3 and markitdown resolvable on the sandbox PATH", () => {
    // Hans clears the environment and fixes PATH starting at /usr/local; /opt
    // is readable but off PATH, so the toolset cannot live in a venv.
    expect(DOCKERFILE).toContain("ln -sf /usr/bin/python3 /usr/local/bin/python3")
    expect(DOCKERFILE).toContain("--break-system-packages")
    expect(DOCKERFILE).not.toMatch(/python3 -m venv/)
    expect(DOCKERFILE).not.toMatch(/^RUN .*virtualenv/m)
    expect(DOCKERFILE).not.toMatch(/^ENV PATH=/m)
  })

  it("inherits the base runtime contract", () => {
    // ENTRYPOINT (`hans-entrypoint`), CMD (`hans serve`), root USER for the
    // supervisor and the image HEALTHCHECK are the base image's contract: a
    // derived image that replaces one silently changes how Hans runs.
    for (const directive of ["ENTRYPOINT", "CMD", "USER", "HEALTHCHECK"]) {
      expect(DOCKERFILE, `${directive} must stay inherited`).not.toMatch(
        new RegExp(`^${directive}\\b`, "m"),
      )
    }
  })

  it("adds no secrets, ports or privilege changes", () => {
    expect(DOCKERFILE).not.toMatch(/^ENV /m)
    expect(DOCKERFILE).not.toMatch(/^EXPOSE /m)
    expect(DOCKERFILE).not.toMatch(/TOKEN|PASSWORD|SECRET/)
    expect(DOCKERFILE).not.toMatch(/curl [^\n]*\| *\S*(sh|bash)/)
    expect(DOCKERFILE).not.toMatch(/--privileged|seccomp=unconfined/)
  })

  it("is documented with its execution boundaries", () => {
    expect(DOC).toContain("openchat-hans")
    expect(DOC).toContain("deploy/hans/Dockerfile")
    expect(DOC).toContain("## Execution boundaries")
    expect(DOC).toContain("cap_drop")
  })
})
