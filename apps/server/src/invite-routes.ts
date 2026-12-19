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
import type { Hono } from "hono"
import {
  inviteAcceptRequestSchema,
  inviteCreateRequestSchema,
} from "@openchat/contracts"
import type { InviteAcceptRequest, InviteCreateResponse, LoginResponse } from "@openchat/contracts"
import { hashAccountPassword } from "./account-bootstrap"
import type { AccountStore } from "./account-store"
import { AccountStoreError } from "./account-store-error"
import { normalizeEmail } from "./account-email"
import { sessionCookie } from "./auth"
import type { AuthSettings, SessionAccount } from "./auth"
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
}

/** One fixed authorization answer for every bad/used/expired token. */
function invalidInvite(c: Parameters<typeof jsonError>[0]): Response {
  return jsonError(c, 400, "invite_invalid", "This invitation is invalid, expired or already used.")
}

export function registerInviteRoutes(app: Hono<AppEnv>, deps: InviteRouteDeps): void {
  const { config, settings, accounts, loginThrottle, accountThrottle, verificationGate } = deps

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
   * Public accept route. It reuses the login protections: per-address and
   * per-email throttles, a failed attempt counted before the bcrypt work, and
   * the shared concurrency gate around hashing. The session cookie is set only
   * after provisioning succeeds, so a downstream failure cannot leave the
   * browser holding a session for a half-provisioned account.
   */
  app.post(INVITE_ACCEPT_PATH, async (c) => {
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = inviteAcceptRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }
    const { token, email, password }: InviteAcceptRequest = parsed.data

    const address = clientAddress(c, config.TRUST_PROXY)
    const addressThrottle = loginThrottle.check(address)
    if (addressThrottle.limited) {
      c.header("Retry-After", String(addressThrottle.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }
    const accountKey = normalizeEmail(email)
    const accountThrottleStatus = accountThrottle.check(accountKey)
    if (accountThrottleStatus.limited) {
      c.header("Retry-After", String(accountThrottleStatus.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }

    loginThrottle.record(address)
    accountThrottle.record(accountKey)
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
      account = accounts.consumeInvite(token, { email, passwordHash })
    } catch (error) {
      if (error instanceof AccountStoreError && error.code === "email_taken") {
        return jsonError(c, 409, "conflict", "An account with this email already exists")
      }
      // unknown / used / expired / bad email: one answer, no store detail.
      return invalidInvite(c)
    }
    loginThrottle.reset(address)
    accountThrottle.reset(accountKey)

    if (deps.provisionAccount) {
      const actorId = accounts
        .users()
        .find((user) => user.role === "super-admin" && !user.disabledAt)?.id
      if (!actorId) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      try {
        const { passwordHash: _passwordHash, ...safeAccount } =
          account as import("./account-store").AccountUser
        await deps.provisionAccount(safeAccount, actorId)
      } catch {
        // The account and its one-time consume remain for out-of-band
        // reconciliation. Never echo the upstream error, token or account id.
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
    }

    c.header("Set-Cookie", sessionCookie(settings, account))
    return c.json({ user: account.email, role: account.role } satisfies LoginResponse)
  })
}
