/**
 * Operational invite routes (v3.0).
 *
 * Invitation-only onboarding: the bootstrap super-admin (or an admin) mints a
 * one-time token, and an anonymous visitor exchanges that token together with
 * an email and password for a normal account and session. The account store
 * owns hashing/atomic consume; this module owns the HTTP protections and the
 * narrow provisioning seam used by the deployment to map the new OpenChat
 * account to its internal Hans identity.
 *
 * Kept out of `auth-routes.ts` so both files stay within the length budget.
 */
import { randomBytes } from "node:crypto"
import type { Hono } from "hono"
import {
  inviteAcceptHeaderRequestSchema,
  inviteAcceptRequestSchema,
  inviteCreateRequestSchema,
} from "@openchat/contracts"
import type { InviteAcceptRequest, InviteCreateResponse, LoginResponse } from "@openchat/contracts"
import { hashAccountPassword } from "./account-bootstrap"
import type { AccountStore } from "./account-store"
import { AccountStoreError } from "./account-store-error"
import { sessionCookie } from "./auth"
import type { AuthSettings, SessionAccount } from "./auth"
import { readTrustedIdentity } from "./header-auth"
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
import { INVITE_ACCEPT_PATH, clientAddress, requireAdmin } from "./middleware"
import { SHARED_IDENTITY_MESSAGE, sharesOneHansIdentity } from "./principal-isolation"
import type { FixedWindowThrottle, VerificationGate } from "./throttle"

/** Fixed, sanitized answer for a provisioning failure; upstream detail never leaks. */
const PROVISION_ERROR_MESSAGE = "Account setup is temporarily unavailable. Please try again later."
const PROVISION_ERROR_CODE = "provisioning_unavailable"

/**
 * The deployment maps a freshly accepted account into its downstream identity
 * as an enabled super-admin. Optional: isolated tests and Basic mode keep their
 * old semantics when no provisioner is wired. The app, not the client, picks
 * `actorId`; the callback never receives a token or an upstream secret.
 */
export type ProvisionAccount = (account: SessionAccount, actorId: string) => Promise<void>

export interface InviteRouteDeps {
  config: EnvConfig
  settings: AuthSettings
  accounts?: AccountStore
  loginThrottle: FixedWindowThrottle
  accountThrottle: FixedWindowThrottle
  verificationGate: VerificationGate
  provisionAccount?: ProvisionAccount
  /** Runtime account mirror (#205); fired after the accepted account is enabled. */
  reconcileAccounts?: import("./account-reconcile").ReconcileAccounts
}

/** One fixed authorization answer for every bad/used/expired token. */
function invalidInvite(c: Parameters<typeof jsonError>[0]): Response {
  return jsonError(c, 400, "invite_invalid", "This invitation is invalid, expired or already used.")
}

/** Stable answers for the two store conflicts; all other errors look like a bad invite. */
function acceptFailure(c: Parameters<typeof jsonError>[0], error: unknown): Response {
  if (error instanceof AccountStoreError) {
    if (error.code === "email_taken") {
      return jsonError(c, 409, "conflict", "An account with this email already exists")
    }
    if (error.code === "external_id_taken") {
      return jsonError(c, 409, "conflict", "This sign-in already has an account")
    }
  }
  return invalidInvite(c)
}

export function registerInviteRoutes(app: Hono<AppEnv>, deps: InviteRouteDeps): void {
  const { config, settings, accounts, loginThrottle, verificationGate } = deps

  /** Downstream mapping after acceptance; identical in both account modes. */
  const provision = async (account: SessionAccount): Promise<boolean> => {
    if (!deps.provisionAccount || !accounts) return true
    const actorId = accounts
      .users()
      .find((user) => user.role === "super-admin" && !user.disabledAt)?.id
    if (!actorId) return false
    try {
      const { passwordHash: _passwordHash, ...safeAccount } =
        account as import("./account-store").AccountUser
      await deps.provisionAccount(safeAccount, actorId)
      return true
    } catch {
      // Never echo the upstream error, token or account id.
      return false
    }
  }

  /** Post-enable mirror trigger; a failed sweep never surfaces to the visitor. */
  const noteAccountChange = (): void => {
    const run = deps.reconcileAccounts
    if (run) void run().catch(() => undefined)
  }

  /**
   * Admin-only mint. The token is returned in this single response and never
   * written to a log or a second field of the store; only its SHA-256 hash is
   * persisted. Role is fixed to `user` by the store, not by request input.
   */
  app.post("/api/accounts/invites", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = inviteCreateRequestSchema.safeParse(body ?? {})
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const actor = c.get("account")
    const created = accounts.createInvite({ createdBy: actor?.id ?? c.get("user") })
    return c.json(
      { token: created.token, expiresAt: created.invite.expiresAt } satisfies InviteCreateResponse,
      201,
    )
  })

  /**
   * Public accept route. Session mode keeps the password form and the login
   * throttles. Header mode binds the trusted identity (hashed uid) to the new
   * account instead: there is no password oracle, so no failure throttle — the
   * invite token remains the only gate on onboarding and the identity comes
   * from the direct socket peer, never from a client header the browser chose.
   */
  app.post(INVITE_ACCEPT_PATH, async (c) => {
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    // A second enabled account without SSO would share the one Hans identity;
    // the invite stays usable once SSO is configured.
    const activeAccounts = accounts.users().filter((user) => !user.disabledAt).length
    if (
      sharesOneHansIdentity({
        backendMode: config.BACKEND_MODE,
        mode: settings.mode,
        ssoHeader: config.HANS_SSO_HEADER,
        enabledAccounts: activeAccounts + 1,
      })
    ) {
      return jsonError(c, 409, "conflict", SHARED_IDENTITY_MESSAGE)
    }
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")

    if (settings.mode === "header") {
      const parsed = inviteAcceptHeaderRequestSchema.safeParse(body)
      if (!parsed.success) {
        return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
      }
      const identity = readTrustedIdentity(c.req.raw, settings, c.env?.remoteAddress)
      if (!identity) {
        // The gate is the login; without its header there is nothing to bind.
        return jsonError(c, 401, "identity_required", "A trusted sign-in is required")
      }
      // Cheap token check before any bcrypt work: a bogus, used or expired
      // token must not buy a cost-12 hash. `consumeInvite` re-checks under the
      // atomic write, so this is only an early exit, never the decision.
      try {
        accounts.checkInvite(parsed.data.token)
      } catch (error) {
        return acceptFailure(c, error)
      }
      if (!verificationGate.tryAcquire()) {
        c.header("Retry-After", "1")
        return jsonError(c, 429, "server_busy", "Too many concurrent attempts")
      }
      // One unknown, random credential: the store still requires a bcrypt
      // digest, but no login can ever supply this value in header mode. It is
      // never logged and is replaced by the gate on every request.
      let passwordHash: string
      try {
        passwordHash = await hashAccountPassword(randomBytes(32).toString("base64url"))
      } finally {
        verificationGate.release()
      }
      let account: SessionAccount
      try {
        // Pending: the account exists for provisioning but cannot sign in
        // until the downstream identity is mapped (#187).
        account = accounts.consumeInvite(parsed.data.token, {
          email: parsed.data.email,
          passwordHash,
          externalId: identity,
          pending: true,
        })
      } catch (error) {
        return acceptFailure(c, error)
      }
      if (!(await provision({ ...account, disabledAt: undefined }))) {
        // The invite reopens and the pending account disappears, so a failed
        // provisioning cannot leave a usable account behind.
        accounts.revokeInviteAcceptance(parsed.data.token, account.id)
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      const enabled = accounts.enable(account.id) ?? account
      // After the enable, so the mirror sees an active account, never the
      // pending/disabled row the provisioning ran against.
      noteAccountChange()
      // No cookie: subsequent requests authenticate with the gate's header.
      return c.json({
        user: enabled.email,
        role: enabled.role,
        authMode: "header" as const,
      } satisfies LoginResponse)
    }

    const parsed = inviteAcceptRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const { token, email, password }: InviteAcceptRequest = parsed.data

    const address = clientAddress(c, config.TRUST_PROXY)
    // Only the address bucket is charged here: the per-account bucket is the
    // victim's, and an anonymous invite attempt must not lock them out (#189).
    const addressThrottle = loginThrottle.check(address)
    if (addressThrottle.limited) {
      c.header("Retry-After", String(addressThrottle.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }

    loginThrottle.record(address)
    // Cheap token check before any bcrypt work: a bogus, used or expired
    // token must not buy a cost-12 hash. `consumeInvite` re-checks under the
    // atomic write, so this is only an early exit, never the decision.
    try {
      accounts.checkInvite(token)
    } catch (error) {
      return acceptFailure(c, error)
    }
    if (!verificationGate.tryAcquire()) {
      c.header("Retry-After", "1")
      return jsonError(c, 429, "server_busy", "Too many concurrent login attempts")
    }
    // Same cost as the bootstrap account flow: every account in one store has
    // a comparable digest, so invite acceptance cannot be a cheap bcrypt path.
    let passwordHash: string
    try {
      passwordHash = await hashAccountPassword(password)
    } finally {
      verificationGate.release()
    }

    let account: SessionAccount
    try {
      account = accounts.consumeInvite(token, { email, passwordHash, pending: true })
    } catch (error) {
      return acceptFailure(c, error)
    }
    loginThrottle.reset(address)

    if (!(await provision({ ...account, disabledAt: undefined }))) {
      accounts.revokeInviteAcceptance(token, account.id)
      return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
    }
    const enabled = accounts.enable(account.id) ?? account
    noteAccountChange()

    c.header("Set-Cookie", sessionCookie(settings, enabled))
    return c.json({ user: enabled.email, role: enabled.role } satisfies LoginResponse)
  })
}
