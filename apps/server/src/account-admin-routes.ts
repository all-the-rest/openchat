/**
 * Account administration routes (#94, slice 1): listing, role assignment,
 * disable/enable and deletion.
 *
 * Split from `auth-routes.ts` so both files stay within the length budget. The
 * guards are server-side on purpose: a hidden UI button is never a control.
 * Every mutation that checks a guard, awaits downstream provisioning and then
 * commits runs on the shared `AdminMutationQueue`, so two interleaved requests
 * cannot both pass the same last-super-admin check.
 */
import type { Hono } from "hono"
import type { AdminMutationQueue } from "./admin-mutation-queue"
import type { AccountStore, AccountUser } from "./account-store"
import type { AppEnv } from "./app"
import type { AuthSettings, SessionAccount } from "./auth"
import type { EnvConfig } from "./env"
import {
  BODY_TOO_LARGE,
  INVALID_JSON,
  jsonError,
  payloadTooLarge,
  readJson,
} from "./http"
import { requireAdmin, requireSuperAdmin } from "./middleware"
import { SHARED_IDENTITY_MESSAGE, sharesOneHansIdentity } from "./principal-isolation"
import type { ReconcileAccounts } from "./account-reconcile"
import {
  createAccountProvisioner,
  PROVISION_ERROR_CODE,
  PROVISION_ERROR_MESSAGE,
} from "./account-provision"
import type { ProvisionAccount } from "./account-provision"

export interface AccountAdminRouteDeps {
  config: EnvConfig
  settings: AuthSettings
  /** Account store; absent in Basic mode, which has no accounts. */
  accounts?: AccountStore
  /** Downstream identity mapping; optional in isolation tests. */
  provisionAccount?: ProvisionAccount
  /** Runtime account mirror (#205), fired after a committed change. */
  reconcileAccounts?: ReconcileAccounts
  /** Ends a removed principal's open SSE hub and push registrations. */
  revokePrincipal?: (principal: string) => void
  clearProjectPresets?: (principal: string) => void
}

/** One password digest never leaves the store through a route. */
function withoutHash(account: AccountUser): SessionAccount {
  const { passwordHash: _passwordHash, ...safe } = account
  return safe
}

export function registerAccountAdminRoutes(
  app: Hono<AppEnv>,
  deps: AccountAdminRouteDeps,
  serializeAdminMutation: AdminMutationQueue,
): void {
  const { config, settings, accounts } = deps

  /**
   * Downstream mapping of one account change, run before the BFF commits so a
   * failed provision leaves the store unchanged. The app selects the enabled
   * super-admin actor.
   */
  const provision = createAccountProvisioner(deps)

  /** Post-commit mirror trigger; runs against the committed store state. */
  const noteAccountChange = (): void => {
    const run = deps.reconcileAccounts
    if (run) void run().catch(() => undefined)
  }

  /**
   * Role assignment: super-admin only. The role is read from the store on
   * every request, so a demotion applies from that account's next request
   * without an epoch bump. Nobody changes their own role (ADR 0013), and the
   * last enabled super-admin can never be demoted.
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
    // section. The actor is re-read inside it: the role seen by the outer gate
    // may have been demoted while this request waited in the queue (#187).
    const actor = c.get("account")
    return serializeAdminMutation(async () => {
      const currentActor = actor ? accounts.findById(actor.id) : undefined
      if (!currentActor || currentActor.disabledAt || currentActor.role !== "super-admin") {
        return jsonError(c, 403, "forbidden", "Super-admin role required")
      }
      const target = accounts.findById(c.req.param("id"))
      if (!target) return jsonError(c, 404, "not_found", "Account not found")
      if (target.id === currentActor.id) {
        return jsonError(c, 409, "conflict", "You cannot change your own role")
      }
      if (
        target.role === "super-admin" &&
        role !== "super-admin" &&
        accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt).length <= 1
      ) {
        // Deliberately conservative: a disabled super-admin is not demoted
        // while only one enabled one exists (finding 8, kept as a note).
        return jsonError(c, 409, "conflict", "The last super-admin cannot be demoted")
      }
      if (!(await provision({ ...withoutHash(target), role }))) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      const updated = accounts.setRole(target.id, role)
      noteAccountChange()
      return c.json({ id: updated?.id, role: updated?.role })
    })
  })

  /**
   * Account overview. Admins and super-admins may read it; the password
   * digest and the session epoch are never part of the answer.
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
   * Enables or disables one account. A disabled account's cookies are rejected
   * on the next request (the middleware checks `disabledAt`, and disable also
   * bumps the epoch).
   *
   * Who may act on whom: an admin only on regular users, a super-admin on
   * everyone else. Nobody changes their own account, and the last enabled
   * super-admin can never be disabled.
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
    return serializeAdminMutation(async () => {
      const currentActor = actor ? accounts.findById(actor.id) : undefined
      // Re-check the role too: a queued action must not run on the strength of
      // the outer gate after its actor was demoted to `user`.
      if (
        !currentActor ||
        currentActor.disabledAt ||
        (currentActor.role !== "admin" && currentActor.role !== "super-admin")
      ) {
        return jsonError(c, 403, "forbidden", "Administrator role required")
      }
      const target = accounts.findById(c.req.param("id"))
      if (!target) return jsonError(c, 404, "not_found", "Account not found")
      if (target.id === currentActor.id) {
        return jsonError(c, 409, "conflict", "You cannot change your own account")
      }
      if (currentActor.role === "admin" && target.role !== "user") {
        return jsonError(c, 403, "forbidden", "Only a super-admin may administer this account")
      }
      if (
        disabled &&
        target.role === "super-admin" &&
        accounts.users().filter((user) => user.role === "super-admin" && !user.disabledAt).length <= 1
      ) {
        // Defence in depth: earlier guards cover the ordinary paths; this
        // keeps the last-enabled-super-admin invariant local (finding 9).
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
      if (!(await provision({
        ...withoutHash(target),
        disabledAt: disabled ? new Date().toISOString() : undefined,
      }))) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      const updated = disabled ? accounts.disable(target.id) : accounts.enable(target.id)
      if (disabled) deps.revokePrincipal?.(target.id)
      noteAccountChange()
      return c.json({ id: updated?.id, role: updated?.role, disabled: Boolean(updated?.disabledAt) })
    })
  })

  /**
   * Deletes one disabled account. Super-admin only: deletion is irreversible
   * for the login and the ADR keeps it a deployment-level action.
   *
   * Disable first (ADR 0013): the Hans principal must already be disabled
   * before the row disappears, so a delete can never leave an active principal
   * behind. The disabled state is provisioned once more before the commit; a
   * failure keeps the row. Cookies die with the missing row, and the open SSE
   * hub and push registrations are revoked explicitly.
   */
  app.delete("/api/accounts/:id", async (c) => {
    const denied = requireSuperAdmin(c)
    if (denied) return denied
    if (!accounts) return jsonError(c, 404, "not_found", "No account store in this mode")
    const actor = c.get("account")
    return serializeAdminMutation(async () => {
      const currentActor = actor ? accounts.findById(actor.id) : undefined
      if (!currentActor || currentActor.disabledAt || currentActor.role !== "super-admin") {
        return jsonError(c, 403, "forbidden", "Super-admin role required")
      }
      const target = accounts.findById(c.req.param("id"))
      if (!target) return jsonError(c, 404, "not_found", "Account not found")
      if (target.id === currentActor.id) {
        return jsonError(c, 409, "conflict", "You cannot delete your own account")
      }
      if (!target.disabledAt) {
        return jsonError(c, 409, "conflict", "Disable the account before deleting it")
      }
      if (!(await provision(withoutHash(target)))) {
        return jsonError(c, 503, PROVISION_ERROR_CODE, PROVISION_ERROR_MESSAGE)
      }
      // Metadata belongs to the account, not its login label. Keep the
      // disabled row retryable if cleanup fails.
      try { deps.clearProjectPresets?.(target.id) } catch {
        return jsonError(c, 503, "preset_cleanup_unavailable", "Account metadata cleanup unavailable")
      }
      if (!accounts.deleteUser(target.id)) {
        return jsonError(c, 404, "not_found", "Account not found")
      }
      deps.revokePrincipal?.(target.id)
      noteAccountChange()
      return c.body(null, 204)
    })
  })
}
