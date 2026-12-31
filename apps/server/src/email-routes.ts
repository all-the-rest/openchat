import type { Context, Hono } from "hono"
import {
  EMAIL_ACCOUNT_LIMIT,
  emailAccountCreateSchema,
  emailAccountUpdateSchema,
  emailSenderPolicySchema,
  type EmailAccountCreate,
  type EmailAccountUpdate,
  type EmailSettings,
} from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  invalidMessage,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { clientAddress, requireAdmin } from "./middleware"
import {
  EMAIL_ACCOUNT_ID,
  EmailError,
  EmailStore,
  newEmailAccountId,
  publicEmailAccount,
  type EmailAccountSecret,
  type StoredEmailAccount,
  type StoredEmailSettings,
} from "./email-store"
import { createEmailProbe, type EmailProbe } from "./email-probe"
import { readEmailSidecarReady, writeEmailSidecar } from "./email-sidecar"
import { FixedWindowThrottle } from "./throttle"

/** Per-address mutation budget: 30 mailbox changes in a fixed 60 s window. */
export const EMAIL_ACTION_LIMIT = 30
export const EMAIL_ACTION_WINDOW_MS = 60_000

const SECRET_KEYS = [
  "password",
  "accessToken",
  "refreshToken",
  "clientId",
  "clientSecret",
  "tokenUrl",
  "scope",
] as const

export interface EmailRouteDeps {
  config: EnvConfig
  /** Account that owns the one running sidecar; absent means a single owner. */
  ownerPrincipal?: string
  /** Tests inject a store over a temp directory. */
  store?: EmailStore
  /** Tests inject an atomic publication failure without a sidecar. */
  publish?: typeof writeEmailSidecar
  /** Tests inject a probe; the default speaks IMAP/SMTP on the network. */
  probe?: EmailProbe
  throttle?: FixedWindowThrottle
}

function secretOf(input: EmailAccountCreate | EmailAccountUpdate): EmailAccountSecret {
  const secret: EmailAccountSecret = {}
  for (const key of SECRET_KEYS) {
    const value = input[key]
    if (value !== undefined) secret[key] = value
  }
  return secret
}

function storedAccount(input: EmailAccountCreate, now: string): StoredEmailAccount {
  const address = input.address.toLowerCase()
  return {
    id: newEmailAccountId(),
    label: input.label,
    address,
    username: (input.username ?? address).toLowerCase(),
    imap: input.imap,
    smtp: input.smtp,
    authKind: input.authKind,
    secret: secretOf(input),
    draftsFolder: input.draftsFolder ?? "Drafts",
    sentFolder: input.sentFolder ?? "Sent",
    allowDelete: input.allowDelete ?? false,
    createdAt: now,
    updatedAt: now,
  }
}

/** Applies a validated patch over one account, re-validating the merged result. */
function mergedAccount(
  existing: StoredEmailAccount,
  patch: EmailAccountUpdate,
  now: string,
): StoredEmailAccount {
  // A switched auth kind must bring its own credential; keeping the old one
  // would either fail upstream (password under oauth2) or silently reuse a
  // credential the owner meant to replace.
  const switched = patch.authKind !== undefined && patch.authKind !== existing.authKind
  const secret = { ...(switched ? {} : existing.secret), ...secretOf(patch) }
  const candidate = {
    label: patch.label ?? existing.label,
    address: patch.address ?? existing.address,
    username: patch.username ?? existing.username,
    imap: patch.imap ?? existing.imap,
    smtp: patch.smtp ?? existing.smtp,
    authKind: patch.authKind ?? existing.authKind,
    draftsFolder: patch.draftsFolder ?? existing.draftsFolder,
    sentFolder: patch.sentFolder ?? existing.sentFolder,
    allowDelete: patch.allowDelete ?? existing.allowDelete,
    ...secret,
  }
  const parsed = emailAccountCreateSchema.safeParse(candidate)
  if (!parsed.success) throw new EmailError("invalid", "The mailbox settings are incomplete")
  return {
    ...existing,
    label: parsed.data.label,
    address: parsed.data.address.toLowerCase(),
    username: (parsed.data.username ?? parsed.data.address).toLowerCase(),
    imap: parsed.data.imap,
    smtp: parsed.data.smtp,
    authKind: parsed.data.authKind,
    secret: secretOf(parsed.data),
    draftsFolder: parsed.data.draftsFolder ?? existing.draftsFolder,
    sentFolder: parsed.data.sentFolder ?? existing.sentFolder,
    allowDelete: parsed.data.allowDelete ?? existing.allowDelete,
    updatedAt: now,
  }
}

/** One fixed body per failure; upstream and store messages never cross. */
function failure(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof EmailError) {
    if (error.code === "publication_pending") {
      return jsonError(c, 502, "email_publication_pending", "Email settings saved; sidecar publication is pending")
    }
    if (error.code === "invalid") {
      return jsonError(c, 400, "email_invalid", "The mailbox settings were rejected")
    }
    if (error.code === "limit") {
      return jsonError(c, 409, "email_limit", "The mailbox limit is reached")
    }
    if (error.code === "not_found") {
      return jsonError(c, 404, "email_unknown_account", "Unknown mailbox")
    }
  }
  return jsonError(c, 502, "email_unavailable", "The email configuration is unavailable")
}

/**
 * Mailbox configuration surface (#161). Every route works on the caller's own
 * encrypted store; a principal never names another principal's data. Only the
 * deployment owner's store feeds the one running sidecar (`active`), so a
 * non-owner's saved settings cannot change what the agent may send with.
 */
export function registerEmailRoutes(app: Hono<AppEnv>, deps: EmailRouteDeps): void {
  const { config } = deps
  // Without a key the surface is off and no route exists: the card hides.
  if (config.EMAIL_SECRET_KEY.length === 0) return
  const store =
    deps.store ??
    new EmailStore({
      dir: config.EMAIL_DATA_DIR,
      key: Buffer.from(config.EMAIL_SECRET_KEY, "base64"),
    })
  const probe = deps.probe ?? createEmailProbe()
  const publish = (record: StoredEmailSettings): Promise<void> =>
    (deps.publish ?? writeEmailSidecar)(config.EMAIL_MCP_DIR, record)
  // Production always supplies the resolved immutable owner. Reconcile from
  // encrypted canonical state, never from residual runtime files.
  if (deps.ownerPrincipal !== undefined) {
    void store.reconcile(deps.ownerPrincipal, publish).catch(() => undefined)
  }
  const throttle =
    deps.throttle ??
    new FixedWindowThrottle({ limit: EMAIL_ACTION_LIMIT, windowMs: EMAIL_ACTION_WINDOW_MS })

  const active = (principal: string): boolean =>
    deps.ownerPrincipal === undefined || principal === deps.ownerPrincipal

  const guard = (c: Context<AppEnv>): Response | undefined => {
    const address = clientAddress(c, config.TRUST_PROXY)
    const status = throttle.check(address)
    if (status.limited) {
      c.header("Retry-After", String(status.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many email configuration changes")
    }
    throttle.record(address)
    return undefined
  }

  async function body(c: Context<AppEnv>): Promise<unknown | Response> {
    const raw = await readJson(c)
    if (raw === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (raw === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    return raw
  }

  const publisherFor = (principal: string) => active(principal) ? publish : undefined

  app.get("/api/email", async (c) => {
    const principal = c.get("user")
    try {
      const outcome = active(principal) ? await store.reconcile(principal, publish) : null
      const record = outcome?.record ?? await store.load(principal)
      const ready = outcome?.published === true && record.revision !== undefined &&
        await readEmailSidecarReady(config.EMAIL_MCP_STATUS_DIR, record.revision)
      const answer: EmailSettings = {
        accounts: record.accounts.map(publicEmailAccount),
        policy: record.policy,
        active: ready,
        publication: outcome === null ? "inactive" : !outcome.published ? "pending" : ready ? "applied" : "published",
      }
      c.header("Cache-Control", "no-store")
      return c.json(answer)
    } catch (error) {
      return failure(c, error)
    }
  })

  app.post("/api/email/accounts", async (c) => {
    const limited = guard(c)
    if (limited) return limited
    const raw = await body(c)
    if (raw instanceof Response) return raw
    const parsed = emailAccountCreateSchema.safeParse(raw)
    if (!parsed.success) {
      return jsonError(c, 400, "email_invalid", invalidMessage(parsed.error))
    }
    const principal = c.get("user")
    try {
      let created: StoredEmailAccount | undefined
      await store.update(principal, (current) => {
        if (current.accounts.length >= EMAIL_ACCOUNT_LIMIT) {
          throw new EmailError("limit", "The mailbox limit is reached")
        }
        created = storedAccount(parsed.data, store.stamp())
        return { ...current, accounts: [...current.accounts, created] }
      }, publisherFor(principal))
      return c.json(publicEmailAccount(created as StoredEmailAccount), 201)
    } catch (error) {
      return failure(c, error)
    }
  })

  app.patch("/api/email/accounts/:id", async (c) => {
    const limited = guard(c)
    if (limited) return limited
    const id = c.req.param("id")
    if (!EMAIL_ACCOUNT_ID.test(id)) {
      return jsonError(c, 404, "email_unknown_account", "Unknown mailbox")
    }
    const raw = await body(c)
    if (raw instanceof Response) return raw
    const parsed = emailAccountUpdateSchema.safeParse(raw)
    if (!parsed.success) {
      return jsonError(c, 400, "email_invalid", invalidMessage(parsed.error))
    }
    const principal = c.get("user")
    try {
      let updated: StoredEmailAccount | undefined
      await store.update(principal, (current) => {
        const index = current.accounts.findIndex((account) => account.id === id)
        if (index === -1) throw new EmailError("not_found", "Unknown mailbox")
        updated = mergedAccount(current.accounts[index] as StoredEmailAccount, parsed.data, store.stamp())
        const accounts = [...current.accounts]
        accounts[index] = updated
        return { ...current, accounts }
      }, publisherFor(principal))
      return c.json(publicEmailAccount(updated as StoredEmailAccount))
    } catch (error) {
      return failure(c, error)
    }
  })

  app.delete("/api/email/accounts/:id", async (c) => {
    const limited = guard(c)
    if (limited) return limited
    const id = c.req.param("id")
    if (!EMAIL_ACCOUNT_ID.test(id)) {
      return jsonError(c, 404, "email_unknown_account", "Unknown mailbox")
    }
    const principal = c.get("user")
    try {
      await store.update(principal, (current) => {
        const accounts = current.accounts.filter((account) => account.id !== id)
        if (accounts.length === current.accounts.length) {
          throw new EmailError("not_found", "Unknown mailbox")
        }
        return { ...current, accounts }
      }, publisherFor(principal))
      return c.json({ ok: true })
    } catch (error) {
      return failure(c, error)
    }
  })

  app.put("/api/email/policy", async (c) => {
    const limited = guard(c)
    if (limited) return limited
    const raw = await body(c)
    if (raw instanceof Response) return raw
    const parsed = emailSenderPolicySchema.safeParse(raw)
    if (!parsed.success) {
      return jsonError(c, 400, "email_invalid", invalidMessage(parsed.error))
    }
    const principal = c.get("user")
    try {
      const record = await store.update(principal, (current) => ({
        ...current,
        policy: parsed.data,
      }), publisherFor(principal))
      return c.json(record.policy)
    } catch (error) {
      return failure(c, error)
    }
  })

  app.post("/api/email/accounts/:id/test", async (c) => {
    // The probe opens an outbound connection to a user-chosen host/port, so
    // it is an admin tool (the SSRF blocklist in email-probe.ts is the second
    // layer, not the gate).
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = guard(c)
    if (limited) return limited
    const id = c.req.param("id")
    if (!EMAIL_ACCOUNT_ID.test(id)) {
      return jsonError(c, 404, "email_unknown_account", "Unknown mailbox")
    }
    const principal = c.get("user")
    try {
      const record = await store.load(principal)
      const account = record.accounts.find((entry) => entry.id === id)
      if (account === undefined) throw new EmailError("not_found", "Unknown mailbox")
      return c.json(await probe(account))
    } catch (error) {
      return failure(c, error)
    }
  })
}
