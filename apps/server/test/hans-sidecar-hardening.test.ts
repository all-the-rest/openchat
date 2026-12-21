import { describe, expect, it } from "vitest"
import { SERVICES, service } from "./hans-compose-fixtures"

/**
 * Static hardening invariants for the Hans sidecars (issue #97): every
 * sidecar drops all capabilities, keeps no-new-privileges, never weakens
 * seccomp, stays read-only with bounded resources and joins only the internal
 * network it needs.
 *
 * The set is derived from the overlay, not hardcoded: a sidecar is a service
 * with a run profile (`hans`, or `google` for the optional Google service),
 * minus the documented `hans` supervisor exemption. `bff` has no profile in
 * the overlay and the parked `code-host` uses the `never` profile.
 */
const SIDECARS = [...SERVICES]
  .filter(
    ([name, block]) =>
      name !== "hans" && /^ {4}profiles:\n {6}- (hans|google|email)$/m.test(block),
  )
  .map(([name]) => name)
  .sort()

/** A service's `networks:` list, sorted. */
function networksOf(name: string): string[] {
  const match = /^ {4}networks:\n((?: {6}- \S+\n?)+)/m.exec(service(name))
  if (match === null) return []
  return (match[1] ?? "")
    .split("\n")
    .map((line) => line.trim().replace(/^- /, ""))
    .filter((entry) => entry !== "")
    .sort()
}

/**
 * Exact network reach per reviewed sidecar: the MCP tools talk only to Hans on
 * `sidecars`, the STT service only on `sttnet`, the Google service only on
 * `googlenet` (Hans) plus `google-egress` (Google itself), and the email sidecar
 * on `sidecars` (Hans) plus `email-egress` (IMAP/SMTP).
 */
const EXPECTED_NETWORKS: Record<string, string[]> = {
  "artifact-tool": ["sidecars"],
  "documents-tool": ["sidecars"],
  "email-mcp": ["email-egress", "sidecars"],
  "google-service": ["google-egress", "googlenet"],
  "memory-tool": ["sidecars"],
  stt: ["sttnet"],
}

describe("sidecar hardening baseline (issue #97)", () => {
  it("keeps exactly the reviewed sidecars and their exact network sets", () => {
    // Tripwire on the derived set: adding or removing a profiled service
    // fails here, so the expectations below can never silently go stale.
    expect(SIDECARS).toEqual([
      "artifact-tool",
      "documents-tool",
      "email-mcp",
      "google-service",
      "memory-tool",
      "stt",
    ])
    expect(Object.keys(EXPECTED_NETWORKS).sort()).toEqual(SIDECARS)
    for (const name of SIDECARS) {
      expect(networksOf(name), name).toEqual(EXPECTED_NETWORKS[name])
    }
  })

  it.each(SIDECARS)("%s drops every capability and keeps no-new-privileges", (name) => {
    const block = service(name)
    expect(block).toMatch(/^ {4}cap_drop:\n {6}- ALL$/m)
    expect(block).toMatch(/^ {4}security_opt:\n {6}- no-new-privileges:true$/m)
    expect(block).not.toMatch(/^ {4}cap_add:/m)
    // Docker's default seccomp profile stays in force: an override could only
    // weaken it here, and `unconfined` must never appear on a sidecar.
    expect(block).not.toMatch(/seccomp=/)
    expect(block).not.toMatch(/apparmor=unconfined/)
    expect(block).not.toMatch(/^ {4}privileged: true$/m)
    expect(block).not.toMatch(/network_mode: host/)
    expect(block).not.toMatch(/^ {4}pid: host$/m)
  })

  it.each(SIDECARS)("%s keeps a read-only rootfs, bounded tmpfs and resource caps", (name) => {
    const block = service(name)
    expect(block).toMatch(/^ {4}read_only: true$/m)
    expect(block).toMatch(/^ {6}- \/tmp:size=\d+m,mode=1777$/m)
    expect(block).toMatch(/^ {4}mem_limit: \S+$/m)
    expect(block).toMatch(/^ {4}mem_reservation: \S+$/m)
    expect(block).toMatch(/^ {4}pids_limit: \d+$/m)
    expect(block).toMatch(/^ {4}cpus: \S+$/m)
    expect(block).not.toMatch(/^ {4}ports:/m)
  })

  it("leaves the Hans supervisor uncapped: it must hand out per-user UIDs", () => {
    // cap_drop ALL would break the supervisor's setuid/setgid/chown contract;
    // Landlock and seccomp constrain the sandboxed commands instead.
    expect(service("hans")).not.toMatch(/cap_drop/)
  })
})
