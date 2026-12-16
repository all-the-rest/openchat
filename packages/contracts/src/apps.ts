import { z } from "zod"

/**
 * App surface: MCP servers and skills of the workspace, plus the availability
 * flag `/api/info` carries so the client can hide the entry. Per-tool
 * inventory/run types live below; hosts without them answer `unsupported`
 * at the port instead of inventing a tool list.
 */

/**
 * Connection states of an MCP server, mirroring the pinned client's
 * `McpServer.status.status`. `needs_auth` is the client's spelling; the UI
 * localises it.
 */
export const APP_STATUSES = [
  "connected",
  "pending",
  "disabled",
  "failed",
  "needs_auth",
] as const
export type AppStatus = (typeof APP_STATUSES)[number]

/** One MCP server of the workspace, as `/api/apps` reports it. */
export interface AppServer {
  /** Host-side name; the identifier `connect`/`disconnect` take. */
  name: string
  title?: string
  status: AppStatus
  /** Only for `failed` and `needs_auth`; already truncated by the adapter. */
  error?: string
  integrationID?: string
  /**
   * Who owns the stored configuration: `api` for a server created through the
   * admin surface, anything else (or absent) for a host/operator-configured
   * server the UI must not offer to remove.
   */
  managedBy?: string
}

/**
 * One skill of the workspace. The host also returns `path` and `content`;
 * both stay upstream because they are workspace-local and can be large.
 */
export interface AppSkill {
  id: string
  name: string
  description?: string
  autoinvoke?: boolean
}

/** Result of `GET /api/apps`. */
export interface AppsResponse {
  /**
   * True when the host answered the capability probe. Independent of the
   * number of servers: an empty deployment is available with no rows.
   */
  available: boolean
  servers: AppServer[]
  skills: AppSkill[]
}

/**
 * App surface availability, delivered with `/api/info` so the client can hide
 * the `/apps` navigation entry without a second request.
 */
export interface AppsSurfaceInfo {
  /** False when the host cannot answer; the UI must hide the entry. */
  available: boolean
}

/**
 * Create one user MCP server. Mirrors the Hans create body: a URL-transport
 * server only (stdio cannot be created over HTTP), with optional header or
 * bearer auth. The credential value is written server-side by the host and
 * never read back through the port. The name shape (ASCII alphanumerics plus
 * `-`/`_`, no `__`) and the URL rule (https anywhere, http only to
 * loopback/LAN, never URL credentials) are the host's own rules.
 */
/**
 * Hans' create-URL rule mirrored (`valid_create_url`): lowercase `http` or
 * `https` scheme, no URL credentials (no `@` in the authority), no fragment,
 * whitespace or controls, hostname neither empty nor dot-edged, and plain
 * `http` only to loopback/LAN targets (https may go anywhere; link-local
 * 169.254.0.0/16 and fe80::/10 are deliberately excluded for http — they
 * reach cloud metadata endpoints). The raw
 * authority checks run before URL parsing so unicode hosts and explicit
 * ports are judged like the host judges them, then the parsed URL re-checks
 * userinfo/protocol/host as defence in depth.
 */
function isLoopbackOrLanHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      // 169.254.0.0/16 link-local is excluded on purpose (Hans
      // `is_loopback_or_lan`): it reaches cloud metadata endpoints.
      (a === 100 && b >= 64 && b <= 127)
    )
  }
  if (host.includes(":")) {
    if (host === "::1") return true
    const first = Number.parseInt(host.split(":")[0] ?? "", 16)
    // Unique-local fc00::/7 only: fe80::/10 link-local is excluded for
    // http exactly like 169.254.0.0/16 (Hans `is_unique_local`, no
    // link-local arm).
    return (first & 0xfe00) === 0xfc00
  }
  // A single-label hostname can only resolve inside the operator's network.
  return !host.includes(".")
}

function isValidCreateUrl(value: string): boolean {
  if (value.includes("#") || /[\s\u0000-\u001f\u007f]/.test(value)) return false
  const schemeEnd = value.indexOf("://")
  if (schemeEnd === -1) return false
  const scheme = value.slice(0, schemeEnd)
  if (scheme !== "http" && scheme !== "https") return false
  const authority = value.slice(schemeEnd + 3).split(/[/\?]/)[0] ?? ""
  if (authority.length === 0 || authority.includes("@")) return false
  let host = authority
  if (host.startsWith("[")) {
    const close = host.indexOf("]")
    if (close === -1) return false
    const tail = host.slice(close + 1)
    if (tail.length > 0 && !tail.startsWith(":")) return false
    if (tail.startsWith(":") && !/^\d+$/.test(tail.slice(1))) return false
    host = host.slice(1, close)
  } else {
    const colon = host.indexOf(":")
    if (colon !== -1) {
      if (!/^\d+$/.test(host.slice(colon + 1))) return false
      host = host.slice(0, colon)
    }
  }
  if (
    host.length === 0 ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    !/^[A-Za-z0-9._:-]+$/.test(host)
  ) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
  if (parsed.username.length > 0 || parsed.password.length > 0) return false
  if (parsed.hostname.length === 0) return false
  if (parsed.protocol === "https:") return true
  return isLoopbackOrLanHost(parsed.hostname)
}

/** Reserved host-owned Google sidecar names (#87): create rejects them at every seam (a user row so named could never be removed). */
export const GOOGLE_SIDECAR_NAMES: ReadonlySet<string> = new Set(["gmail-mcp", "calendar-mcp"])
export const createMcpServerRequestSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "name may only contain ASCII letters, digits, '-' and '_'")
    .refine((value) => !value.includes("__"), {
      message: "name must not contain '__'",
    })
    .refine((value) => !GOOGLE_SIDECAR_NAMES.has(value), { message: "name is reserved for a host Google sidecar" }),
  description: z.string().max(512).optional(),
  transport: z.literal("url"),
  url: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .refine(isValidCreateUrl, {
      message:
        "url must be http(s) without credentials or fragment; http only to loopback/LAN targets",
    }),
  auth: z
    .object({
      kind: z.enum(["none", "header", "bearer"]),
      /**
       * Header name for `kind: "header"`; hosts apply their default when absent.
       * Mirrors Hans' `valid_header_name`: an RFC 7230 token (which also
       * excludes every control character).
       */
      name: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .regex(/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/, {
          message: "auth name must be an HTTP header token",
        })
        .optional(),
      value: z
        .string()
        .min(1)
        .max(4096)
        // Hans rejects Rust `char::is_control` (U+0000-001F + U+007F-009F).
        .refine((value) => !/[\u0000-\u001f\u007f-\u009f]/.test(value), {
          message: "auth value must not contain control characters",
        })
        .optional(),
    })
    .refine(
      (value) =>
        (value.kind !== "none" || (value.name === undefined && value.value === undefined)) &&
        (value.kind !== "header" || value.value !== undefined) &&
        (value.kind !== "bearer" || (value.value !== undefined && value.name === undefined)),
      {
        message:
          "auth: none takes no name/value, header and bearer require a value, bearer takes no name",
      },
    )
    .optional(),
})

export type CreateMcpServerRequest = z.infer<typeof createMcpServerRequestSchema>

/** Answer of a successful create: the row starts `disabled` until connected. */
export interface CreatedMcpServer {
  name: string
  description: string | null
  transport: string
  status: AppStatus
  /** Who owns the stored configuration, e.g. `api` for a UI-created server. */
  managedBy: string
}

/**
 * Probe/reconnect answer for one server. `status` is the host's spelling
 * (`ready`, `needs_auth`, `unavailable`, …); `error` is a fixed host code or
 * `null`. `tools` holds discovered tool names only — never upstream text.
 */
export interface McpServerTestResult {
  name: string
  status: string
  error: string | null
  protocolVersion: string | null
  /** Present on reconnect answers: whether the server stays host-disabled. */
  disabled?: boolean
  tools: string[]
  toolCount: number
}

/** Per-tool permission mode: run freely, ask first, or never run. */
export const MCP_TOOL_MODES = ["allow", "ask", "block"] as const
export type McpToolMode = (typeof MCP_TOOL_MODES)[number]

/**
 * One discovered tool of a server with its policy state. `classification`
 * is the host's read/write guess (`read`, `write`, `unknown`); it is shown
 * as reported, never upgraded by the adapter. A `pending` tool changed (or
 * is new) since approval and cannot be enabled until approved.
 * `inputSchema` is the host-sanitized JSON schema, bounded by the adapter.
 */
export interface McpToolPolicy {
  server: string
  name: string
  description: string
  classification: string
  enabled: boolean
  mode: McpToolMode
  pending: boolean
  approved: boolean
  /** `approved` or `pending-review`, as the host reports it. */
  status: string
  fingerprint?: string
  approvedDescription?: string | null
  approvedClassification?: string | null
  inputSchema?: unknown
}

/** Server detail with its tool policies (`GET .../tools`). */
export interface McpServerTools {
  name: string
  status: string
  protocolVersion: string | null
  eventsCapable: boolean
  disabled: boolean
  description: string | null
  tools: McpToolPolicy[]
}

/** One push-event type a server offers (Hans `events/list` discovery). */
export interface McpServerEvent {
  name: string
  description: string | null
  /** Delivery modes the server declares for this event, e.g. `push`. */
  delivery: string[]
  /**
   * True when the event's input schema declares required properties, so a
   * trigger needs supplied `args` (derived adapter-side from the schema's
   * `required` list only — the schema itself never crosses).
   */
  requiresArgs: boolean
}

/**
 * Event discovery of one MCP server: which push events exist before an
 * event-triggered schedule names one. `eventsCapable: false` with an empty
 * list is the honest answer for servers without the events extension.
 */
export interface McpServerEvents {
  name: string
  status: string
  eventsCapable: boolean
  events: McpServerEvent[]
}

export const setMcpToolPolicyRequestSchema = z
  .object({
    enabled: z.boolean().optional(),
    mode: z.enum(MCP_TOOL_MODES).optional(),
  })
  .refine((value) => value.enabled !== undefined || value.mode !== undefined, {
    message: "Provide at least one of enabled or mode",
  })

export type SetMcpToolPolicyRequest = z.infer<typeof setMcpToolPolicyRequestSchema>

/** Approve one or more pending tools, or every pending tool with `all`. */
export const approveMcpToolsRequestSchema = z
  .object({
    tools: z.array(z.string().trim().min(1).max(256)).min(1).max(256).optional(),
    all: z.boolean().optional(),
  })
  .refine((value) => (value.all === true) !== (value.tools !== undefined), {
    message: "Provide either tools or all: true, not both and not neither",
  })

export type ApproveMcpToolsRequest = z.infer<typeof approveMcpToolsRequestSchema>

/**
 * One permission-gated tool run. `approved` answers an `ask`-mode tool;
 * it never overrides `block`, a disabled tool, or a pending review.
 */
export const runMcpToolRequestSchema = z.object({
  arguments: z.record(z.string(), z.unknown()),
  approved: z.boolean().optional(),
})

export type RunMcpToolRequest = z.infer<typeof runMcpToolRequestSchema>

/** Successful run answer; `result` is the host-sanitized tool payload. */
export interface McpToolRunResult {
  server: string
  tool: string
  ok: true
  result: unknown
}

/**
 * Google connect (#87): the owner's personal Google account behind the Gmail
 * and Calendar sidecars. Hans owns the OAuth logic and the token store; the
 * port carries status words, the Hans-built login URL and the one-time
 * callback pair only — never a token. `connecting` is a UI-local transient
 * (the redirect is in flight), and a revoked grant reads back as plain
 * `disconnected` because Hans deletes the stored tokens on disconnect.
 */
export const GOOGLE_CONNECT_STATES = ["disconnected", "connected", "needs_auth"] as const
export type GoogleConnectState = (typeof GOOGLE_CONNECT_STATES)[number]

/**
 * Status answer of the Google connect surface. `account` is the owner's own
 * connected address (single-owner UI, locked decision 7) or `null` while
 * disconnected; `scopes` are the granted scope short names (for example
 * `gmail.modify`). No token material, ever.
 */
export interface GoogleStatus {
  state: GoogleConnectState
  account: string | null
  scopes: string[]
}

/** The Hans-built authorization URL the browser is redirected to verbatim. */
export interface GoogleLoginUrl {
  url: string
}

/**
 * The single-use callback pair forwarded from the BFF callback route to
 * Hans. Exactly these two keys cross the port: the authorization code and
 * the CSRF state. PKCE verifier and token exchange stay Hans-side.
 */
export interface GoogleCallbackExchange {
  code: string
  state: string
}
