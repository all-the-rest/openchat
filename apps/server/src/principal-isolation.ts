import { usesAccountIdentities } from "./account-auth"
import type { BackendMode } from "./env"

/** One fixed answer for a second account without per-user Hans identity. */
export const SHARED_IDENTITY_MESSAGE =
  "Multiple accounts require HANS_SSO_HEADER; otherwise they share one Hans identity"

export interface IdentityIsolation {
  backendMode: BackendMode
  mode: "session" | "basic" | "header"
  ssoHeader: string
  /** Enabled accounts the deployment would have, including the new one. */
  enabledAccounts: number
}

/**
 * True when more than one enabled account would authenticate against Hans as
 * the same service user. The BFF still isolates stores and sessions, but the
 * backend cannot tell the accounts apart, so a second account is refused
 * rather than silently sharing an identity (#187, Astra review).
 */
export function sharesOneHansIdentity(options: IdentityIsolation): boolean {
  return (
    options.backendMode === "hans" &&
    usesAccountIdentities(options.mode) &&
    options.ssoHeader === "" &&
    options.enabledAccounts > 1
  )
}
