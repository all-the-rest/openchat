/**
 * Login, identity and logout routes (#94, slice B).
 *
 * Split out of `routes.ts` so the account-backed login (per-account and
 * per-address throttles, the bcrypt gate, the session cookie) keeps its own
 * file within the length budget. The login route is exempt from the
 * authentication middleware and owns its throttling; `me` and `logout` run
 * behind it.
 */
import type { Hono } from "hono"
import { changePasswordRequestSchema, loginRequestSchema } from "@openchat/contracts"
import type { LoginResponse, LogoutResponse } from "@openchat/contracts"
import { hashAccountPassword } from "./account-bootstrap"
import { registerAccountAdminRoutes } from "./account-admin-routes"
import { createAdminMutationQueue } from "./admin-mutation-queue"
import { clearSessionCookie, constantTimeEqual, sessionCookie } from "./auth"
import type { AuthSettings, CredentialVerifier } from "./auth"
import { readTrustedDisplayName } from "./header-auth"
import type { AccountStore } from "./account-store"
import { registerInviteRoutes } from "./invite-routes"
import type { ProvisionAccount } from "./invite-routes"
import { normalizeEmail } from "./account-email"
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
import { clientAddress } from "./middleware"
import type { FixedWindowThrottle, VerificationGate } from "./throttle"

/** Fixed `Retry-After` for a login rejected by the concurrency gate. */
export const LOGIN_BUSY_RETRY_AFTER_SECONDS = 1
const PROVISION_ERROR_MESSAGE = "Account setup is temporarily unavailable. Please try again later."
const PROVISION_ERROR_CODE = "provisioning_unavailable"

export interface AuthRouteDeps {
  config: EnvConfig
  settings: AuthSettings
  /** Account store; absent in Basic mode, which never reads it. */
  accounts?: AccountStore
  /** Per-address failures; shared with the node adapter's pre-buffer gate. */
  loginThrottle: FixedWindowThrottle
  /** Per-account failures; independent of the address bucket. */
  accountThrottle: FixedWindowThrottle
  /** Caps concurrent bcrypt rounds; shared by every login request. */
  verificationGate: VerificationGate
  /** Injected by tests to hold a verification open; defaults to the store. */
  verify?: CredentialVerifier
  /**
   * Optional downstream mapping of a newly accepted account, run before a
   * session cookie is issued. The app selects the enabled super-admin actor.
   */
  provisionAccount?: ProvisionAccount
  /**
   * Runtime account mirror (#205); fired after a committed account change so
   * Hans converges without waiting for the hourly sweep.
   */
  reconcileAccounts?: import("./account-reconcile").ReconcileAccounts
  /**
   * Ends a disabled principal's open SSE hub and push registrations (#187).
   * The account epoch already rejects its cookies; this closes the streams
   * that were opened while it was enabled.
   */
  revokePrincipal?: (principal: string) => void
}

export type { ProvisionAccount } from "./invite-routes"

export function registerAuthRoutes(app: Hono<AppEnv>, deps: AuthRouteDeps): void {
  const { config, settings, accounts, loginThrottle, accountThrottle, verificationGate } = deps
  // One queue per app: role, disable and delete changes check + commit
  // atomically, and the login re-read below shares it.
  const serializeAdminMutation = createAdminMutationQueue()
  const verify: CredentialVerifier =
    deps.verify ??
    ((email, password) =>
      accounts ? accounts.verifyPassword(email, password) : Promise.resolve(null))
  const provision = async (account: import("./auth").SessionAccount): Promise<boolean> => {
    if (!deps.provisionAccount || !accounts) return true
    const actorId = accounts
      .users()
      .find((user) => user.role === "super-admin" && !user.disabledAt)?.id
    if (!actorId) return false
    try {
      await deps.provisionAccount(account, actorId)
      return true
    } catch {
      console.warn("[openchat] downstream account provisioning failed")
      return false
    }
  }

  app.post("/api/auth/login", async (c) => {
    // Header mode has no password: the gate is the only login. The route stays
    // registered (404, not a missing path) so a stale SPA learns the difference
    // from a network error and hides its form via `/api/auth/me`.
    if (settings.mode === "header") {
      return jsonError(c, 404, "not_found", "Login is disabled in header mode")
    }
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) {
      return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    }
    const parsed = loginRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }

    const address = clientAddress(c, config.TRUST_PROXY)
    const addressThrottle = loginThrottle.check(address)
    if (addressThrottle.limited) {
      c.header("Retry-After", String(addressThrottle.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }

    // Basic mode keeps its environment credential and never reads the account
    // store, exactly as before accounts existed; it also sets no cookie.
    if (settings.mode === "basic") {
      const user = settings.user
      // Both halves are compared before combining: `&&` on the calls would
      // skip the password compare for a wrong user name.
      const userMatches = constantTimeEqual(user, parsed.data.user)
      const passwordMatches = constantTimeEqual(settings.password, parsed.data.password)
      const matches = userMatches && passwordMatches
      loginThrottle.record(address)
      if (!matches) {
        return jsonError(c, 401, "invalid_credentials", "Invalid user or password")
      }
      loginThrottle.reset(address)
      return c.json({ user } satisfies LoginResponse)
    }

    // Per account and per address: one shared bucket for an email means a
    // distributed attacker cannot spend another address's budget on it, while
    // the address bucket still stops one client from spraying many emails.
    const accountKey = normalizeEmail(parsed.data.user)
    const accountThrottleStatus = accountThrottle.check(accountKey)
    if (accountThrottleStatus.limited) {
      c.header("Retry-After", String(accountThrottleStatus.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
    }

    // Every attempt is counted before the password check, so a parallel burst
    // cannot all reach bcrypt while the budget still reads empty. A success
    // resets both buckets: a successful attempt does not stay counted for the
    // rest of the window, it clears the failures in front of it.
    loginThrottle.record(address)
    accountThrottle.record(accountKey)
    if (!verificationGate.tryAcquire()) {
      c.header("Retry-After", String(LOGIN_BUSY_RETRY_AFTER_SECONDS))
      return jsonError(c, 429, "server_busy", "Too many concurrent login attempts")
    }

    let account
    try {
      account = await verify(parsed.data.user, parsed.data.password)
    } finally {
      // Also runs when bcrypt throws on a malformed hash, so a bad row in the
      // store cannot wedge the gate shut.
      verificationGate.release()
    }
    if (!account) {
      return jsonError(c, 401, "invalid_credentials", "Invalid user or password")
    }
    // The verified snapshot may be stale: a concurrent disable or demotion
    // must not be overwritten by provisioning the old role/enabled state
    // (#187). The admin mutations use the same queue, so re-read and commit
    // are one critical section.
    const outcome = await serializeAdminMutation(async () => {
      const current = accounts?.findById(account.id)
      if (accounts && (!current || current.disabledAt)) return "disabled" as const
      const { passwordHash: _passwordHash, ...safeAccount } = current ?? account
      return (await provision(safeAccount)) ? ("ok" as const) : ("failed" as const)
    })
    if (outcome === "disabled") {
      return jsonError(c, 401, "invalid_credentials", "Invalid user or password")
    }
    if (outcome === "failed") {
      return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
    }
    loginThrottle.reset(address)
    accountThrottle.reset(accountKey)
    c.header("Set-Cookie", sessionCookie(settings, account))
    return c.json({ user: account.email, role: account.role } satisfies LoginResponse)
  })

  app.get("/api/auth/me", (c) => {
    // The visible identity is the account email; the session principal itself
    // is the opaque account id and stays server-side. Header mode additionally
    // carries the Authentik name as display metadata (#197): it is read only
    // from the trusted proxy and never keys the account.
    const account = c.get("account")
    const displayName =
      settings.mode === "header"
        ? readTrustedDisplayName(c.req.raw, settings, c.env?.remoteAddress)
        : undefined
    return c.json({
      user: account?.email ?? c.get("user"),
      ...(displayName ? { displayName } : {}),
      ...(account ? { role: account.role } : {}),
      ...(settings.mode === "header" ? { authMode: "header" as const } : {}),
    } satisfies LoginResponse)
  })

  app.post("/api/auth/logout", (c) => {
    if (settings.mode === "header") {
      // There is no local cookie to clear: ending the Authentik session is the
      // only sign-out. The SPA navigates to this URL; the BFF never logs it.
      return c.json({ url: config.AUTHENTIK_END_SESSION_URL } satisfies LogoutResponse)
    }
    c.header("Set-Cookie", clearSessionCookie(settings))
    return c.body(null, 204)
  })

  /**
   * Self-service password change (#94, slice 2). The current password is
   * required: a stolen cookie alone must not let someone lock the owner out.
   * The store replaces the digest and bumps the session epoch in one write, so
   * every other cookie of this account dies; this browser gets a fresh cookie
   * for the new epoch so the person who changed it stays signed in.
   */
  app.post("/api/auth/password", async (c) => {
    // Header mode has no password form, and Basic mode has no account store.
    if (settings.mode !== "session" || !accounts) {
      return jsonError(c, 404, "not_found", "Password change is not available in this mode")
    }
    const account = c.get("account")
    if (!account) return jsonError(c, 401, "unauthorized", "Authentication required")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const parsed = changePasswordRequestSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(c, 400, "invalid_request", invalidMessage(parsed.error))
    }

    // Same two buckets as login: a stolen cookie must not become an
    // unthrottled password oracle, and one address cannot spray accounts.
    const address = clientAddress(c, config.TRUST_PROXY)
    const addressThrottle = loginThrottle.check(address)
    if (addressThrottle.limited) {
      c.header("Retry-After", String(addressThrottle.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed attempts")
    }
    const accountKey = account.email
    const accountThrottleStatus = accountThrottle.check(accountKey)
    if (accountThrottleStatus.limited) {
      c.header("Retry-After", String(accountThrottleStatus.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", "Too many failed attempts")
    }

    // Count the attempt before the bcrypt work, like login: a parallel burst
    // must not all reach the compare while the budget still reads empty.
    loginThrottle.record(address)
    accountThrottle.record(accountKey)
    if (!verificationGate.tryAcquire()) {
      c.header("Retry-After", String(LOGIN_BUSY_RETRY_AFTER_SECONDS))
      return jsonError(c, 429, "server_busy", "Too many concurrent login attempts")
    }

    let updated
    try {
      const verified = await verify(account.email, parsed.data.currentPassword)
      if (!verified || verified.id !== account.id) {
        return jsonError(c, 401, "invalid_credentials", "Invalid user or password")
      }
      updated = accounts.changePassword(
        account.id,
        await hashAccountPassword(parsed.data.newPassword),
      )
    } finally {
      verificationGate.release()
    }
    if (!updated) return jsonError(c, 401, "unauthorized", "Authentication required")
    loginThrottle.reset(address)
    accountThrottle.reset(accountKey)
    c.header("Set-Cookie", sessionCookie(settings, updated))
    return c.body(null, 204)
  })

  registerInviteRoutes(app, deps)
  registerAccountAdminRoutes(app, deps, serializeAdminMutation)
}
