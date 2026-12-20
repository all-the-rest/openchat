/**
 * Account-backed auth modes (#112).
 *
 * `session` and `header` both authenticate a browser as one of the stored
 * accounts; they differ only in who establishes the identity (the BFF's login
 * form vs the Authentik gate). Every per-account decision must therefore treat
 * them alike: Hans reconciliation, warm/boot principals, the push principal
 * merge and the shared-service-identity warning. `basic` is the environment
 * credential only and keeps the legacy `OPENCHAT_USER` path.
 */
export type AuthModeLike = "session" | "basic" | "header"

export function usesAccountIdentities(mode: AuthModeLike): boolean {
  return mode === "session" || mode === "header"
}
