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
import type { LoginResponse, LogoutResponse } from "@openchat/contracts"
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
import { clientAddress, requireAdmin, requireSuperAdmin } from "./middleware"
import { SHARED_IDENTITY_MESSAGE, sharesOneHansIdentity } from "./principal-isolation"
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

/**
 * Serializes the admin mutations below. Their last-super-admin guard is a
 * read, the downstream provision is an `await` and the commit follows: two
 * interleaved requests would both pass the guard and could leave the
 * deployment with zero enabled super-admins. The BFF is one process, so an
 * in-process promise queue is enough. A failed run never blocks the next.
 */
function createMutationQueue(): <T>(run: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = tail.then(run, run)
    tail = result.catch(() => undefined)
    return result
  }
}

export function registerAuthRoutes(app: Hono<AppEnv>, deps: AuthRouteDeps): void {
  const { config, settings, accounts, loginThrottle, accountThrottle, verificationGate } = deps
  // One queue per app: role and disable changes check + commit atomically.
  const serializeAdminMutation = createMutationQueue()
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
  /**
   * Post-commit mirror trigger. It runs after the store write, never between
   * the downstream provision and the commit, so the sweep reads the committed
   * state; the runner serializes its own runs and never throws at the caller.
   */
  const noteAccountChange = (): void => {
    const run = deps.reconcileAccounts
    if (run) void run().catch(() => undefined)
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
    // The guard, the awaited provision and the commit are one critical
    // section; see `createMutationQueue`. The actor is re-read inside it: the
    // role seen by the outer gate may have been demoted while this request
    // waited in the queue (#187).
    const actor = c.get("account")
    return serializeAdminMutation(async () => {
      const currentActor = actor ? accounts.findById(actor.id) : undefined
      if (accounts && (!currentActor || currentActor.disabledAt || currentActor.role !== "super-admin")) {
        return jsonError(c, 403, "forbidden", "Super-admin role required")
      }
      const target = accounts.findById(c.req.param("id"))
      if (!target) return jsonError(c, 404, "not_found", "Account not found")
      if (
        target.role === "super-admin" &&
        role !== "super-admin" &&
        accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt).length <= 1
      ) {
        return jsonError(c, 409, "conflict", "The last super-admin cannot be demoted")
      }
      const { passwordHash: _passwordHash, ...safeTarget } = target
      if (!(await provision({ ...safeTarget, role }))) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      const updated = accounts.setRole(target.id, role)
      noteAccountChange()
      return c.json({ id: updated?.id, role: updated?.role })
    })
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
    // Same critical section as the role route: check, await, commit. Actor
    // and target are both re-read here, so a queued action cannot run after
    // its actor was demoted or disabled (#187).
    return serializeAdminMutation(async () => {
      const currentActor = actor ? accounts.findById(actor.id) : undefined
      // Re-check the role too: a queued action must not run on the strength of
      // the outer gate after its actor was demoted to `user`.
      if (
        accounts &&
        (!currentActor ||
          currentActor.disabledAt ||
          (currentActor.role !== "admin" && currentActor.role !== "super-admin"))
      ) {
        return jsonError(c, 403, "forbidden", "Administrator role required")
      }
      const target = accounts.findById(c.req.param("id"))
      if (!target) return jsonError(c, 404, "not_found", "Account not found")
      if (target.id === currentActor?.id) {
        return jsonError(c, 409, "conflict", "You cannot change your own account")
      }
      if (currentActor?.role === "admin" && target.role !== "user") {
        return jsonError(c, 403, "forbidden", "Only a super-admin may administer this account")
      }
      if (
        disabled &&
        target.role === "super-admin" &&
        accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt).length <= 1
      ) {
        return jsonError(c, 409, "conflict", "The last enabled super-admin cannot be disabled")
      }
      // Re-enabling a second account without SSO would share one Hans identity.
      if (
        !disabled &&
        target.disabledAt !== undefined &&
        sharesOneHansIdentity({
          backendMode: config.BACKEND_MODE,
          mode: settings.mode,
          ssoHeader: config.HANS_SSO_HEADER,
          enabledAccounts: accounts.users().filter((user) => !user.disabledAt).length + 1,
        })
      ) {
        return jsonError(c, 409, "conflict", SHARED_IDENTITY_MESSAGE)
      }
      const { passwordHash: _passwordHash, ...safeTarget } = target
      if (!(await provision({ ...safeTarget, disabledAt: disabled ? new Date().toISOString() : undefined }))) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      const updated = disabled ? accounts.disable(target.id) : accounts.enable(target.id)
      if (disabled) deps.revokePrincipal?.(target.id)
      noteAccountChange()
      return c.json({ id: updated?.id, role: updated?.role, disabled: Boolean(updated?.disabledAt) })
    })
  })

  registerInviteRoutes(app, deps)
}
