import { z } from "zod"

/**
 * Email MCP surface (issue #161): the user's IMAP/SMTP mailboxes and the
 * sender policy the upstream `@all-the.rest/email-mcp` sidecar enforces.
 *
 * The wire types here are deliberately secret-free: an account summary says
 * whether a credential is stored (`hasSecret`) and never carries one. Secrets
 * are accepted write-only by the create/update schemas and live encrypted in
 * the BFF store; the sidecar receives them as environment variables whose
 * names only appear in its generated config file.
 */

/** Upstream account limit the BFF enforces so the config stays bounded. */
export const EMAIL_ACCOUNT_LIMIT = 10
/** Per-rule-list cap (allow and deny each), mirroring a bounded config file. */
export const EMAIL_RULE_LIMIT = 100
/** Recipient-list cap: named groups the agent may address as `@name`. */
export const EMAIL_RECIPIENT_LIST_LIMIT = 20
export const EMAIL_RECIPIENT_LIST_MEMBERS = 100

/**
 * Host-owned email sidecar rows (issue #161): a user-created server with one
 * of these names could never be removed, so create rejects them at every
 * seam, like the Google sidecar names.
 */
export const EMAIL_SIDECAR_NAMES: ReadonlySet<string> = new Set(["openchat-email"])

export const EMAIL_AUTH_KINDS = ["password", "oauth2"] as const
export type EmailAuthKind = (typeof EMAIL_AUTH_KINDS)[number]

/** One IMAP or SMTP endpoint; TLS is explicit, never inferred from the port. */
export interface EmailServerSettings {
  host: string
  port: number
  secure: boolean
}

/** One mailbox as the browser sees it: never a credential, never a token. */
export interface EmailAccountSummary {
  id: string
  label: string
  /** Mail address; also the IMAP/SMTP login unless `username` differs. */
  address: string
  username: string
  imap: EmailServerSettings
  smtp: EmailServerSettings
  authKind: EmailAuthKind
  draftsFolder: string
  sentFolder: string
  /** Upstream `allowDelete`: `delete_message` stays unavailable when false. */
  allowDelete: boolean
  /** True when a credential (password or OAuth token) is stored. */
  hasSecret: boolean
  createdAt: string
  updatedAt: string
}

/**
 * One recipient rule, exactly the upstream union: a literal address string,
 * `{domain}` (exact domain, `*.sub` for strict subdomains) or `{regex}`.
 */
export type EmailRecipientRule = string | { domain: string } | { regex: string }

/** Upstream `security.send`; deny-by-default when `allow` is empty. */
export interface EmailSenderPolicy {
  allow: EmailRecipientRule[]
  deny: EmailRecipientRule[]
  /** Named groups addressable as `@name` in to/cc/bcc. */
  recipientLists: Record<string, string[]>
  /** Apply the policy to drafts too; off by default so drafts stay possible. */
  applyToDrafts: boolean
  /** Additionally allow each account's own address; never replaces `allow`. */
  allowSelf: boolean
}

/** Safe defaults: nothing may be sent until the owner adds an allow rule. */
export const EMAIL_SENDER_POLICY_DEFAULT: EmailSenderPolicy = {
  allow: [],
  deny: [],
  recipientLists: {},
  applyToDrafts: false,
  allowSelf: false,
}

/** `GET /api/email`: this principal's mailboxes and policy. */
export interface EmailSettings {
  accounts: EmailAccountSummary[]
  policy: EmailSenderPolicy
  /**
   * True only when the deployment owner's exact current revision is
   * published and acknowledged ready by the running shared sidecar.
   * Non-owners remain inactive.
   */
  active: boolean
  /** Optional for older/fake servers; published means atomically staged, not live. */
  publication?: "applied" | "published" | "pending" | "inactive"
}

/** Sanitized test-connection outcomes; an upstream message never crosses. */
export const EMAIL_TEST_CODES = [
  "ok",
  "imap_unreachable",
  "imap_auth",
  "imap_tls",
  "smtp_unreachable",
  "smtp_auth",
  "smtp_tls",
  "oauth_failed",
  "timeout",
  "unsupported",
] as const
export type EmailTestCode = (typeof EMAIL_TEST_CODES)[number]

export interface EmailTestResult {
  ok: boolean
  code: EmailTestCode
}

const HOST_PATTERN = /^[A-Za-z0-9._:-]+$/
const ADDRESS_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9._:-]+$/
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const LIST_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

function isHost(value: string): boolean {
  return (
    value.length <= 253 &&
    HOST_PATTERN.test(value) &&
    !value.startsWith(".") &&
    !value.endsWith(".") &&
    !value.includes("..")
  )
}

function isAddress(value: string): boolean {
  return value.length <= 320 && ADDRESS_PATTERN.test(value)
}

/**
 * An https URL with no embedded credentials. `tokenUrl` is rendered into the
 * sidecar's non-secret config file, so `https://user:secret@host/token` would
 * leak the secret there; userinfo is refused at the contract and re-checked
 * when the stored record is parsed.
 */
export function isSafeTokenUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "https:" && url.username === "" && url.password === ""
  } catch {
    return false
  }
}

/** CR, LF and NUL would break the line-based IMAP/SMTP exchanges. */
const CONTROL_CHARS = /[\u0000\r\n]/

/** Free text sent to a mail server: no control characters, ever. */
function mailText(min: number, max: number) {
  return z
    .string()
    .min(min)
    .max(max)
    .refine((value) => !CONTROL_CHARS.test(value), {
      message: "must not contain control characters",
    })
}

/** Plain host name or IP literal, never a URL or a scheme. */
export const emailHostSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .refine(isHost, { message: "host must be a hostname or IP address without a scheme" })

export const emailAddressSchema = z
  .string()
  .trim()
  .min(3)
  .max(320)
  .refine(isAddress, { message: "address must be one email address" })

export const emailServerSchema = z.object({
  host: emailHostSchema,
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
})

export const emailRecipientRuleSchema = z.union([
  z.string().trim().min(1).max(320),
  z.object({ domain: z.string().trim().min(1).max(253) }).strict(),
  z.object({ regex: z.string().min(1).max(256) }).strict(),
])

export const emailSenderPolicySchema = z.object({
  allow: z.array(emailRecipientRuleSchema).max(EMAIL_RULE_LIMIT),
  deny: z.array(emailRecipientRuleSchema).max(EMAIL_RULE_LIMIT),
  recipientLists: z
    .record(
      z.string().regex(LIST_NAME_PATTERN),
      z.array(z.string().trim().min(1).max(320)).max(EMAIL_RECIPIENT_LIST_MEMBERS),
    )
    .refine((lists) => Object.keys(lists).length <= EMAIL_RECIPIENT_LIST_LIMIT, {
      message: `at most ${EMAIL_RECIPIENT_LIST_LIMIT} recipient lists`,
    }),
  applyToDrafts: z.boolean(),
  allowSelf: z.boolean(),
})

/** Credential fields accepted write-only; never part of any response type. */
const secretFields = {
  /** App password for `authKind: "password"`. */
  password: mailText(1, 4096).optional(),
  /** Static OAuth2 access token (alternative to a refresh token). */
  accessToken: mailText(1, 8192).optional(),
  /** OAuth2 refresh token; needs `tokenUrl` and usually `clientId`. */
  refreshToken: mailText(1, 8192).optional(),
  clientId: mailText(1, 256).trim().optional(),
  clientSecret: mailText(1, 4096).optional(),
  tokenUrl: z
    .string()
    .trim()
    .max(2048)
    .refine(isSafeTokenUrl, { message: "tokenUrl must be an https URL without userinfo" })
    .optional(),
  scope: mailText(1, 512).trim().optional(),
}

const accountFields = {
  label: z.string().trim().min(1).max(64),
  address: emailAddressSchema,
  /** IMAP/SMTP login; defaults to `address` when omitted. */
  username: mailText(1, 320).trim().optional(),
  imap: emailServerSchema,
  smtp: emailServerSchema,
  authKind: z.enum(EMAIL_AUTH_KINDS),
  draftsFolder: z.string().trim().min(1).max(128).optional(),
  sentFolder: z.string().trim().min(1).max(128).optional(),
  allowDelete: z.boolean().optional(),
}

/** One auth method's credential must be complete before the store accepts it. */
function authProblems(
  value: {
    authKind?: EmailAuthKind
    password?: string
    accessToken?: string
    refreshToken?: string
    tokenUrl?: string
    clientId?: string
    clientSecret?: string
  },
  context: z.core.$RefinementCtx,
): void {
  if (value.authKind === "password") {
    if (value.password === undefined) {
      context.addIssue({ code: "custom", path: ["password"], message: "password is required" })
    }
    for (const key of ["accessToken", "refreshToken"] as const) {
      if (value[key] !== undefined) {
        context.addIssue({ code: "custom", path: [key], message: "not allowed for password auth" })
      }
    }
  }
  if (value.authKind === "oauth2") {
    if (value.password !== undefined) {
      context.addIssue({ code: "custom", path: ["password"], message: "not allowed for oauth2 auth" })
    }
    if (value.accessToken === undefined && value.refreshToken === undefined) {
      context.addIssue({
        code: "custom",
        path: ["accessToken"],
        message: "accessToken or refreshToken is required",
      })
    }
    if (value.refreshToken !== undefined && value.tokenUrl === undefined) {
      context.addIssue({ code: "custom", path: ["tokenUrl"], message: "tokenUrl is required with refreshToken" })
    }
    if (value.clientSecret !== undefined && value.clientId === undefined) {
      context.addIssue({ code: "custom", path: ["clientId"], message: "clientId is required with clientSecret" })
    }
  }
}

export const emailAccountCreateSchema = z
  .object({ ...accountFields, ...secretFields })
  .superRefine(authProblems)

export type EmailAccountCreate = z.infer<typeof emailAccountCreateSchema>

/**
 * Update: every field optional. The BFF merges it over the stored record and
 * re-validates the merged account, so an omitted secret keeps the stored one
 * and a switched auth kind must bring its own credential.
 */
export const emailAccountUpdateSchema = z
  .object({ ...accountFields, ...secretFields })
  .partial()
  .superRefine((value, context) => {
    if (value.authKind === undefined) return
    authProblems(value, context)
  })

export type EmailAccountUpdate = z.infer<typeof emailAccountUpdateSchema>

/** One named recipient list entry, validated by the policy schema. */
export const emailEnvName = z.string().regex(ENV_NAME_PATTERN)
