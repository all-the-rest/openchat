import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { ROOT, block } from "./remote-deploy-fixtures"

/**
 * The edge fragment as text (Hans path, #66, #112). Structural pins only — what
 * a later edit could silently undo: the two origins, the Authentik gate scoped
 * to chat, forged identity headers stripped before the gate, the SSE path in a
 * handle without `encode`, the internal write route refused at the edge, and no
 * gate on the artifact origin or a parked `code.` site.
 *
 * `caddy validate` and the routing probe are recorded in
 * docs/implementation/20-remote-deploy.md; they need the image, not this test.
 */

const CADDY = readFileSync(join(ROOT, "deploy", "remote", "Caddyfile.openchat"), "utf8")

function site(host: string): string {
  return block(CADDY, `${host}.__OPENCHAT_DOMAIN__ {`, "\n}")
}

/** `x-authentik-uid` → `X-Authentik-Uid`, the Caddy header spelling. */
function titleHeader(value: string): string {
  return value.replace(/(^|-)([a-z])/g, (_match, separator: string, letter: string) =>
    `${separator}${letter.toUpperCase()}`,
  )
}

describe("Caddy fragment", () => {
  it("serves the SSE path in a handle without encode and compresses the rest", () => {
    const chat = site("chat")
    const sse = block(chat, "\thandle /api/events* {", "\n\t}")
    const rest = block(chat, "\thandle {", "\n\t}")

    expect(sse).toContain("reverse_proxy openchat-bff:8787")
    expect(sse).toContain("flush_interval -1")
    expect(sse).toContain("header_up X-Forwarded-For {remote_host}")
    expect(sse).not.toMatch(/^\s*encode\b/m)
    expect(rest).toContain("encode zstd gzip")
    expect(rest).toContain("reverse_proxy openchat-bff:8787")
    expect(chat.indexOf("\thandle /api/events* {")).toBeLessThan(chat.indexOf("\thandle {"))

    // The artifact origin serves signed, byte-identical documents: no encode,
    // no compression, no cache header of its own.
    expect(site("artifacts")).not.toMatch(/^\s*encode\b/m)
    expect(site("artifacts")).toContain("reverse_proxy openchat-artifact-host:4100")
    expect(CADDY).not.toContain("@compressible")
    expect(CADDY.match(/encode zstd gzip/g)).toHaveLength(1)
  })

  it("refuses the internal write route at the edge before it reaches the BFF", () => {
    const chat = site("chat")
    const internal = block(chat, "\thandle /internal/* {", "\n\t}")

    // 404, not 403: the edge must not confirm that the route exists.
    expect(internal).toContain("respond 404")
    expect(internal).not.toMatch(/^\s*(encode|reverse_proxy)\b/m)
    // Before the catch-all, or the proxy would answer first.
    expect(chat.indexOf("\thandle /internal/* {")).toBeLessThan(chat.indexOf("\thandle {"))

    // The guard is Caddy-only: the in-network MCP sidecar talks to the BFF
    // directly, so nothing else may block /internal/*.
    // The sidecars call the BFF directly on the internal network; that wiring
    // lives in compose.hans.yaml, not in this edge fragment.
    const hansCompose = readFileSync(join(ROOT, "compose.hans.yaml"), "utf8")
    expect(hansCompose).toContain("OPENCHAT_BFF_URL: http://bff:8787")
    expect(CADDY).toContain("handle /internal/*")
  })

  it("gates the chat origin only, copying the stable uid and stripping forgeries", () => {
    const chat = site("chat")
    const artifacts = site("artifacts")

    // One gate, inside the chat site block. The matcher exempts the status
    // probe and the container-only internal routes; every other chat path
    // (including SSE and the SPA shell) runs through it.
    expect(chat.match(/^\s*forward_auth\b/gm)).toHaveLength(1)
    expect(chat).toContain("forward_auth @gate_exempt authentik:9000")
    expect(chat).toContain("uri /outpost.goauthentik.io/auth/caddy")
    expect(chat).toContain("not path /healthz /internal/*")

    const copied = block(chat, "\tcopy_headers {", "\n\t\t}")
    for (const header of ["X-Authentik-Uid", "X-Authentik-Username", "X-Authentik-Email"]) {
      expect(copied).toContain(header)
    }
    // Groups are authorization data and must stay with the IdP: the BFF does
    // not map them to roles, so they are never copied.
    expect(copied).not.toContain("X-Authentik-Groups")

    // Every identity header a client could plant is deleted before the gate.
    // The deleted uid is exactly the one the BFF is configured to read.
    for (const header of [
      "request_header -X-Authentik-Uid",
      "request_header -X-Authentik-Username",
      "request_header -X-Authentik-Email",
      "request_header -X-Authentik-Groups",
      "request_header -Remote-User",
      "request_header -Remote-Name",
      "request_header -Remote-Email",
      "request_header -Remote-Groups",
    ]) {
      expect(chat).toContain(`\t${header}`)
    }
    const bffIdentityHeader = readFileSync(
      join(ROOT, "deploy", "env.example"),
      "utf8",
    ).match(/^AUTH_IDENTITY_HEADER=([a-z-]+)$/m)?.[1]
    expect(bffIdentityHeader).toBe("x-authentik-uid")
    expect(chat).toContain(`\trequest_header -${titleHeader(bffIdentityHeader ?? "")}`)

    // The gate is scoped: artifacts has no forward_auth, no header stripping
    // and no basic auth anywhere in the fragment.
    expect(artifacts).not.toContain("forward_auth")
    expect(artifacts).not.toContain("X-Authentik-")
    expect(CADDY).not.toMatch(/^\s*basic_auth\b/m)
    expect(CADDY).toContain("X-Frame-Options \"DENY\"")
  })

  it("declares only the chat and artifact origins and keeps the XFF overwrite", () => {
    for (const host of ["chat", "artifacts"]) {
      expect(CADDY).toContain(`${host}.__OPENCHAT_DOMAIN__ {`)
    }
    // code-host is parked on Hans: no origin, no proxy to an absent service.
    expect(CADDY).not.toContain("code.__OPENCHAT_DOMAIN__")
    expect(CADDY).not.toContain("openchat-code-host")
    expect(CADDY.match(/flush_interval -1/g)).toHaveLength(2)
    expect(CADDY.match(/header_up X-Forwarded-For \{remote_host\}/g)).toHaveLength(2)
  })
})
