import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { contentSecurityPolicy } from "../src/static"
import { ROOT } from "./remote-deploy-fixtures"

/**
 * The edge fragment as text (Hans path, #66, #112). Structural pins only — what
 * a later edit could silently undo: the two origins, the Authentik gate scoped
 * to chat and running before every handler, forged identity headers stripped
 * before the gate, the SSE path in a handle without `encode`, the internal write
 * route refused at the edge, and no gate on the artifact origin or a parked
 * `code.` site.
 *
 * Extraction is brace-aware on purpose: `route` sorts AFTER `handle` in Caddy's
 * directive order, so "the route appears earlier in the file" proves nothing.
 * The handlers must be *nested inside* the same route, after the gate.
 * `caddy validate`/`caddy adapt` and the routing probe are recorded in
 * docs/implementation/20-remote-deploy.md; they need the image, not this test.
 */

const CADDY = readFileSync(join(ROOT, "deploy", "remote", "Caddyfile.openchat"), "utf8")

/** Inner text of the brace-delimited block whose `{` follows `start`. */
function nested(text: string, start: string): string {
  const at = text.indexOf(start)
  if (at < 0) throw new Error(`missing ${start}`)
  const open = text.indexOf("{", at)
  let depth = 0
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1
    else if (text[index] === "}") {
      depth -= 1
      if (depth === 0) return text.slice(open + 1, index)
    }
  }
  throw new Error(`unbalanced ${start}`)
}

function site(host: string): string {
  return nested(CADDY, `${host}.__OPENCHAT_DOMAIN__ {`)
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
    const sse = nested(chat, "handle /api/events* {")
    const rest = nested(chat, "\n\t\thandle {")

    expect(sse).toContain("reverse_proxy openchat-bff:8787")
    expect(sse).toContain("flush_interval -1")
    expect(sse).toContain("header_up X-Forwarded-For {remote_host}")
    expect(sse).not.toMatch(/^\s*encode\b/m)
    expect(rest).toContain("encode zstd gzip")
    expect(rest).toContain("reverse_proxy openchat-bff:8787")
    expect(chat.indexOf("handle /api/events* {")).toBeLessThan(chat.indexOf("\n\t\thandle {"))

    // The artifact origin serves signed, byte-identical documents: no encode,
    // no compression, no cache header of its own.
    expect(site("artifacts")).not.toMatch(/^\s*encode\b/m)
    expect(site("artifacts")).toContain("reverse_proxy openchat-artifact-host:4100")
    expect(CADDY).not.toContain("@compressible")
    expect(CADDY.match(/encode zstd gzip/g)).toHaveLength(1)
  })

  it("sends a CSP on chat that matches the BFF's own policy", () => {
    const chat = site("chat")
    const csp = /Content-Security-Policy "([^"]+)"/.exec(chat)?.[1]
    // One policy, two enforcers (the edge and the BFF): identical directives,
    // so the intersection never narrows the app. Only the artifact origin is
    // framed - Hans has no code. site.
    expect(csp).toBe(contentSecurityPolicy(["https://artifacts.__OPENCHAT_DOMAIN__"]))
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("frame-src 'self' https://artifacts.__OPENCHAT_DOMAIN__")
    // The artifact origin serves the framed document; it keeps its own headers.
    expect(site("artifacts")).not.toContain("Content-Security-Policy")
  })

  it("refuses the internal write route at the edge before it reaches the BFF", () => {
    const chat = site("chat")
    const internal = nested(chat, "handle /internal/* {")

    // 404, not 403: the edge must not confirm that the route exists.
    expect(internal).toContain("respond 404")
    expect(internal).not.toMatch(/^\s*(encode|reverse_proxy)\b/m)
    // Before the catch-all, or the proxy would answer first.
    expect(chat.indexOf("handle /internal/* {")).toBeLessThan(chat.indexOf("\n\t\thandle {"))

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
    expect(chat).toContain(
      "not path /healthz /internal/* /shared/* /api/share/* /assets/* /sw.js /manifest.webmanifest /icons/*",
    )

    const copied = nested(chat, "copy_headers {")
    for (const header of [
      "X-Authentik-Uid",
      "X-Authentik-Username",
      "X-Authentik-Email",
      "X-Authentik-Groups",
    ]) {
      expect(copied).toContain(header)
    }
    // Groups are copied only from the gate (#204): the BFF can use them to
    // create an account when AUTH_SIGNUP_GROUP matches, never to grant a role.
    // Exactly one copy line - the client value is stripped before the gate
    // (asserted below), so this is the outpost's value.
    expect(copied.match(/X-Authentik-Groups/g)).toHaveLength(1)

    // `route` preserves literal order, but it also sorts AFTER `handle`: a
    // gate in a top-level route would run only after the catch-all answered.
    // Pin the nesting: every chat handle lives inside the same route, after
    // the gate, and every strip precedes the gate.
    const route = nested(chat, "route {")
    const gateAt = route.indexOf("forward_auth @gate_exempt")
    expect(gateAt).toBeGreaterThanOrEqual(0)
    const ordering = ["handle /api/events* {", "handle /internal/* {", "\n\t\thandle {"]
    for (const [position, handle] of ordering.entries()) {
      const at = route.indexOf(handle)
      expect(at, handle).toBeGreaterThan(gateAt)
      if (position > 0) {
        expect(at, handle).toBeGreaterThan(route.indexOf(ordering[position - 1] ?? ""))
      }
    }
    // A handle outside the route would let the proxy answer before the gate.
    const outside = chat.replace(route, "").match(/^\s*handle\b/gm) ?? []
    expect(outside).toHaveLength(0)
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
      const at = route.indexOf(`\t\t${header}`)
      expect(at, header).toBeGreaterThanOrEqual(0)
      expect(at, header).toBeLessThan(gateAt)
    }
    const bffIdentityHeader = readFileSync(
      join(ROOT, "deploy", "env.example"),
      "utf8",
    ).match(/^AUTH_IDENTITY_HEADER=([a-z-]+)$/m)?.[1]
    expect(bffIdentityHeader).toBe("x-authentik-uid")
    expect(route).toContain(`\t\trequest_header -${titleHeader(bffIdentityHeader ?? "")}`)

    // The gate is scoped: artifacts has no forward_auth, no header stripping
    // and no basic auth anywhere in the fragment.
    expect(artifacts).not.toContain("forward_auth")
    expect(artifacts).not.toContain("X-Authentik-")
    expect(CADDY).not.toMatch(/^\s*basic_auth\b/m)
    expect(CADDY).toContain("X-Frame-Options \"DENY\"")
  })

  it("keeps the public share paths and static shell outside the gate", () => {
    const route = nested(site("chat"), "route {")
    const exempt = nested(route, "@gate_exempt {")
    // `/shared/<token>` and `/api/share/<token>` are bearer-token reads, not
    // sessions. The BFF still exempts only GET /api/share/* and authorizes
    // every other method, so the edge exempts the path prefixes.
    expect(exempt).toContain("/shared/*")
    expect(exempt).toContain("/api/share/*")
    expect(exempt).toContain("/healthz")
    expect(exempt).toContain("/internal/*")
    // The anonymous share page must load the shell: index.html references
    // /assets/*, /manifest.webmanifest and /icons/*, and the PWA registers
    // /sw.js. All are public build outputs of apps/web/dist (no user data).
    const paths = exempt.match(/not path ([^\n]+)/)?.[1]?.trim().split(/\s+/) ?? []
    expect([...paths].sort()).toEqual(
      [
        "/healthz",
        "/internal/*",
        "/shared/*",
        "/api/share/*",
        "/assets/*",
        "/sw.js",
        "/manifest.webmanifest",
        "/icons/*",
      ].sort(),
    )
    // A separate negation keeps native modules public without exempting HTML.
    const patterns = [...exempt.matchAll(/^\s*not path_regexp runeAssets (\S+)$/gm)]
    expect(patterns).toHaveLength(1)
    const native = new RegExp(patterns[0]![1]!)
    const dir = "/rune-0123456789abcdef"
    for (const file of [
      "app.js", "app_bg.wasm", "snippets/rune-ab12/src/bridge.js",
      "assets/worker-B_23.mjs", "assets/ort-wasm-simd.wasm",
    ]) {
      expect(`${dir}/${file}`).toMatch(native)
    }
    for (const path of [
      "/api/info", `/api${dir}/app.js`, "/rune-evil/app.js", "/rune/app.js",
      `${dir}0/app.js`, `${dir}/index.html`, `${dir}/settings`,
      `${dir}/../private.js`, `${dir}/app.js.html`,
    ]) {
      expect(path).not.toMatch(native)
    }
    // `/api/auth/me` must stay gated: forward_auth copies the identity header
    // for it, and the SPA skips /me on /shared/* instead. `/api/info` is never
    // called on that route (SurfaceProvider lives in the protected shell).
    expect(paths).not.toContain("/api/auth/me")
    expect(paths).not.toContain("/api/info")
    // A named-matcher reference inside `not` does not adapt; keep it inline.
    expect(exempt).not.toContain("not @")
    // The matcher precedes the gate it scopes, in the same route.
    expect(route.indexOf("@gate_exempt")).toBeLessThan(route.indexOf("forward_auth @gate_exempt"))
    // /internal/* stays gate-exempt but refused: the handle still 404s.
    expect(nested(route, "handle /internal/* {")).toContain("respond 404")
  })

  it("marks exactly the gate for the gate-only rollback", () => {
    const route = nested(site("chat"), "route {")
    const begin = route.indexOf("# openchat-gate:begin")
    const end = route.indexOf("# openchat-gate:end")
    expect(begin).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(begin)
    const marked = route.slice(begin, end)
    expect(marked).toContain("forward_auth @gate_exempt")
    expect(marked).toContain("request_header -X-Authentik-Uid")
    expect(marked).not.toContain("handle ")
    // The handlers survive a gate-only rollback.
    expect(route.indexOf("handle /api/events*")).toBeGreaterThan(end)
  })

  it("declares only the chat and artifact origins and keeps the XFF overwrite", () => {
    for (const host of ["chat", "artifacts"]) {
      expect(CADDY).toContain(`${host}.__OPENCHAT_DOMAIN__ {`)
    }
    expect(CADDY.match(/flush_interval -1/g)).toHaveLength(2)
    expect(CADDY.match(/header_up X-Forwarded-For \{remote_host\}/g)).toHaveLength(2)
  })
})
