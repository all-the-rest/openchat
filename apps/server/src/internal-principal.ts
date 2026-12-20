/**
 * End-user principal handling for the BFF `/internal/*` routes (#97).
 *
 * The MCP sidecars are the only callers of these routes. They verify Hans'
 * signed per-call assertion and forward the verified user/session in a second
 * HMAC envelope keyed by the internal bearer token (see
 * `@openchat/contracts/internal-principal`). This module is the BFF half:
 * check that envelope, refuse an unknown or disabled account, and run the
 * store access in that principal's context so `createOwnedStore` selects the
 * principal's directory instead of the owner's legacy one.
 *
 * The principal is required only in header-SSO mode: that is the multi-user
 * identity, and the only mode where Hans forwards a real end user. Without it
 * the deployment is single-owner and the legacy behaviour stays unchanged.
 */
import { checkInternalPrincipal } from "@openchat/contracts/internal-principal"
import type { InternalPrincipal } from "@openchat/contracts/internal-principal"
import { runWithHansUser } from "@openchat/opencode"
import type { EnvConfig } from "./env"

export const PRINCIPAL_REQUIRED_MESSAGE = "A verified user principal is required"
export const PRINCIPAL_UNKNOWN_MESSAGE = "The user principal is not an active account"
export const PRINCIPAL_UNAVAILABLE_MESSAGE =
  "The account registry is unavailable; the user principal cannot be verified"
export const PRINCIPAL_FOREIGN_SESSION_MESSAGE =
  "The user principal does not own this session"

/** The account lookup the principal check needs; `AccountStore` satisfies it. */
export interface PrincipalAccounts {
  findById(id: string): { disabledAt?: string } | undefined
}

export interface PrincipalOwners {
  owner(sessionID: string): string | undefined
}

export type PrincipalDecision =
  | { ok: true; principal?: InternalPrincipal }
  | { ok: false; status: 403 | 503; code: string; message: string }

/** Header SSO is the multi-user identity; nothing else forwards an end user. */
export function principalRequired(config: EnvConfig): boolean {
  return config.HANS_SSO_HEADER.length > 0
}

export interface ReadPrincipalOptions {
  config: EnvConfig
  /** The internal bearer token shared with this sidecar. */
  token: string
  /** The logical route scope; must match the sidecar's signed scope. */
  scope: string
  accounts?: PrincipalAccounts
  /** Injected clock for tests; milliseconds. */
  now?: () => number
}

/**
 * Verifies the forwarded principal. A missing envelope is allowed only in
 * single-owner mode; a partial, stale or forged one is always refused.
 *
 * With header SSO off the deployment is single-owner: the principal is still
 * verified (never trusted blindly), but it is not applied. Hans in Basic-auth
 * mode signs for its service user, which is not a BFF account, and the only
 * store is the owner's legacy one. With SSO on, an account that no longer
 * exists (or is disabled) is refused even when correctly signed.
 */
export function readInternalPrincipal(
  header: (name: string) => string | undefined,
  options: ReadPrincipalOptions,
): PrincipalDecision {
  const required = principalRequired(options.config)
  const checked = checkInternalPrincipal({
    secret: options.token,
    scope: options.scope,
    header,
    nowSeconds: Math.floor((options.now?.() ?? Date.now()) / 1000),
  })
  if (!checked.ok) {
    if (checked.reason === "missing" && !required) return { ok: true }
    return {
      ok: false,
      status: 403,
      code: "principal_invalid",
      message: PRINCIPAL_REQUIRED_MESSAGE,
    }
  }
  if (!required) return { ok: true }
  // Fail closed: a signed principal that cannot be matched to an account is
  // not usable, and "no registry configured" must never mean "accept it".
  if (options.accounts === undefined) {
    return {
      ok: false,
      status: 503,
      code: "principal_unavailable",
      message: PRINCIPAL_UNAVAILABLE_MESSAGE,
    }
  }
  const account = options.accounts.findById(checked.principal.user)
  if (account === undefined || account.disabledAt !== undefined) {
    return {
      ok: false,
      status: 403,
      code: "principal_unknown",
      message: PRINCIPAL_UNKNOWN_MESSAGE,
    }
  }
  return { ok: true, principal: checked.principal }
}

/** Runs store work as the verified principal; absent keeps the owner context. */
export function runAsPrincipal<T>(principal: InternalPrincipal | undefined, fn: () => T): T {
  return principal === undefined ? fn() : runWithHansUser(principal.user, fn)
}

/**
 * Fail closed on session ownership: a named session must be known to belong
 * to the principal. No session named (memory ops, legacy artifact writes)
 * needs no check because the store itself is already the principal's.
 */
export function ownsSession(
  owners: PrincipalOwners | undefined,
  sessionID: string | undefined,
  principal: InternalPrincipal,
): boolean {
  if (sessionID === undefined) return true
  return owners?.owner(sessionID) === principal.user
}
