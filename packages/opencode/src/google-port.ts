import type {
  GoogleCallbackExchange,
  GoogleLoginUrl,
  GoogleStatus,
} from "@openchat/contracts"

/**
 * The Google connect fragment of the `ChatBackend` port (#87). Split out so
 * `index.ts` stays within the file-length budget; `ChatBackend` extends this
 * fragment, so every adapter still implements one surface. Hans owns the
 * OAuth/token logic behind it (hans#85); tokens never cross this port.
 */
export interface GoogleConnectPort {
  /**
   * Google connect status (#87): connected/needs_auth/disconnected plus the
   * account label and granted scopes — never a token. Throws `unsupported`
   * on hosts with no Google surface (live OpenCode; Hans until its OAuth
   * routes land, hans#85).
   */
  googleStatus(): Promise<GoogleStatus>
  /**
   * Builds the Google authorization URL server-side (#106 owns `state` +
   * PKCE, 10-minute single-use; `access_type=offline`, `prompt=consent`).
   * `redirectUri` is the BFF callback derived from the request origin; the
   * service validates it against its allowed origins. Adapters that build the
   * URL themselves (Hans) accept and ignore it. The browser is redirected to
   * the returned URL verbatim. Throws `unsupported` where the host has no
   * Google surface.
   */
  googleLoginUrl(options?: { redirectUri?: string }): Promise<GoogleLoginUrl>
  /**
   * Forwards the one-time `{code, state}` pair from the BFF callback to the
   * host, which exchanges it server-side. Tokens never cross this port.
   * Throws `invalid` for a rejected pair and `unsupported` where the host
   * has no Google surface.
   */
  exchangeGoogleCallback(input: GoogleCallbackExchange): Promise<void>
  /**
   * Revokes the Google grant host-side and deletes the stored tokens; the
   * next status reads `disconnected`. Throws `unsupported` where the host
   * has no Google surface.
   */
  disconnectGoogle(): Promise<void>
}
