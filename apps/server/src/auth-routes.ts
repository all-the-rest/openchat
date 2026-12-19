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
import { loginRequestSchema } from "@openchat/contracts"
import type { LoginResponse } from "@openchat/contracts"
import { clearSessionCookie, constantTimeEqual, sessionCookie } from "./auth"
import type { AuthSettings, CredentialVerifier } from "./auth"
import type { AccountStore } from "./account-store"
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
import { clientAddress, requireAdmin, requireSuperAdmin } from "./middleware"
import type { FixedWindowThrottle, VerificationGate } from "./throttle"

/** Fixed `Retry-After` for a login rejected by the concurrency gate. */
export const LOGIN_BUSY_RETRY_AFTER_SECONDS = 1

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
}

export function registerAuthRoutes(app: Hono<AppEnv>, deps: AuthRouteDeps): void {
  const { config, settings, accounts, loginThrottle, accountThrottle, verificationGate } = deps
  const verify: CredentialVerifier =
    deps.verify ??
    ((email, password) =>
      accounts ? accounts.verifyPassword(email, password) : Promise.resolve(null))

  app.post("/api/auth/login", async (c) => {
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
    loginThrottle.reset(address)
    accountThrottle.reset(accountKey)
    c.header("Set-Cookie", sessionCookie(settings, account))
    return c.json({ user: account.email, role: account.role } satisfies LoginResponse)
  })

  app.get("/api/auth/me", (c) => {
    // The visible identity is the account email; the session principal itself
    // is the opaque account id and stays server-side. Basic mode has no
    // account, so it carries no role.
    const account = c.get("account")
    return c.json({
      user: account?.email ?? c.get("user"),
      ...(account ? { role: account.role } : {}),
    } satisfies LoginResponse)
  })

  app.post("/api/auth/logout", (c) => {
    c.header("Set-Cookie", clearSessionCookie(settings))
    return c.body(null, 204)
  })

  /**
   * Role assignment (#94, slice C): super-admin only. The role is read from
   * the store on every request, so a demotion applies from that account's
   * next request without an epoch bump - but the last super-admin can never
   * be demoted, or the deployment would lose its only role authority.
   */
  app.patch("/api/accounts/:id/role", async (c) => {
    const denied = requireSuperAdmin(c)
    if (denied) return denied
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const role = (body as { role?: unknown }).role
    if (role !== "super-admin" && role !== "admin" && role !== "user") {
      return jsonError(c, 400, "invalid_request", "role must be super-admin, admin or user")
    }
    const target = accounts.findById(c.req.param("id"))
    if (!target) return jsonError(c, 404, "not_found", "Account not found")
    if (
      target.role === "super-admin" &&
      role !== "super-admin" &&
      accounts.users().filter((user) => user.role === "super-admin").length <= 1
    ) {
      return jsonError(c, 409, "conflict", "The last super-admin cannot be demoted")
    }
    const updated = accounts.setRole(target.id, role)
    return c.json({ id: updated?.id, role: updated?.role })
  })

  /**
   * Account overview for the administration surface (#94, slice C). Admins and
   * super-admins may read it; the password digest and the session epoch are
   * never part of the answer.
   */
  app.get("/api/accounts", (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    return c.json({
      accounts: accounts.users().map(({ id, email, role, disabledAt, createdAt }) => ({
        id, email, role, disabledAt: disabledAt ?? null, createdAt,
      })),
    })
  })

  /**
   * Enables or disables one account (#94, slice C). A disabled account's
   * cookies are rejected on the next request (the middleware checks
   * `disabledAt`, and the disable also bumps the epoch).
   *
   * Who may act on whom: an admin only on regular users, a super-admin on
   * everyone else. Nobody changes their own account, and the last enabled
   * super-admin can never be disabled - the deployment would lose its only
   * role authority.
   */
  app.patch("/api/accounts/:id/disabled", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    const actor = c.get("account")
    const body = await readJson(c)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c)
    if (body === INVALID_JSON) return jsonError(c, 400, "invalid_request", "Invalid JSON body")
    const disabled = (body as { disabled?: unknown }).disabled
    if (typeof disabled !== "boolean") {
      return jsonError(c, 400, "invalid_request", "disabled must be a boolean")
    }
    const target = accounts.findById(c.req.param("id"))
    if (!target) return jsonError(c, 404, "not_found", "Account not found")
    if (target.id === actor?.id) {
      return jsonError(c, 409, "conflict", "You cannot change your own account")
    }
    if (actor?.role === "admin" && target.role !== "user") {
      return jsonError(c, 403, "forbidden", "Only a super-admin may administer this account")
    }
    if (
      disabled &&
      target.role === "super-admin" &&
      accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt).length <= 1
    ) {
      return jsonError(c, 409, "conflict", "The last enabled super-admin cannot be disabled")
    }
    const updated = disabled ? accounts.disable(target.id) : accounts.enable(target.id)
    return c.json({ id: updated?.id, role: updated?.role, disabled: Boolean(updated?.disabledAt) })
  })
}
