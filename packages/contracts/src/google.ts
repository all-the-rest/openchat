/**
 * Google connect contract (#87/#106): the owner's personal Google account
 * behind the Gmail and Calendar surfaces. The OpenChat Google service owns
 * the OAuth logic and the encrypted token store (#106); the port carries
 * status words, the service-built login URL and the one-time callback pair
 * only — never a token. `connecting` is a UI-local transient (the redirect is
 * in flight), and a revoked grant reads back as plain `disconnected` because
 * disconnect deletes the stored tokens.
 */
/**
 * `not_configured` (#288): the instance has not set up its Google OAuth
 * client yet (no web client credentials on the Google service, or no Google
 * surface on the Hans backend). Distinct from `disconnected`, where setup is
 * done and only the owner's sign-in is missing — the UI shows the admin
 * setup guide for it instead of a connect button.
 */
export const GOOGLE_CONNECT_STATES = [
  "disconnected",
  "connected",
  "needs_auth",
  "not_configured",
] as const
export type GoogleConnectState = (typeof GOOGLE_CONNECT_STATES)[number]

/** OAuth client kind a Google grant is bound to. */
export type GoogleOAuthClientKind = "web" | "desktop"

/**
 * Status answer of the Google connect surface. `account` is the owner's own
 * connected address (single-owner UI, locked decision 7) or `null` while
 * disconnected or not configured; `scopes` are the granted scope short names (for example
 * `gmail.modify`). No token material, ever.
 */
export interface GoogleStatus {
  state: GoogleConnectState
  account: string | null
  scopes: string[]
  /** Present only when a Desktop-imported grant needs CLI re-import. */
  recovery?: "desktop_import"
  /** Present when setup is blocked by a missing OAuth client pair. */
  configuration?: { missingClient: GoogleOAuthClientKind }
}

/** The service-built authorization URL the browser is redirected to verbatim. */
export interface GoogleLoginUrl {
  url: string
}

/**
 * The single-use callback pair forwarded from the BFF callback route to the
 * Google service. Exactly these two keys cross the port: the authorization
 * code and the CSRF state. PKCE verifier and token exchange stay server-side.
 */
export interface GoogleCallbackExchange {
  code: string
  state: string
}
