import type {
  InviteAcceptHeaderRequest,
  InviteAcceptRequest,
  LoginResponse,
  LogoutResponse,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/**
 * Browser-auth endpoints: local login (session/basic), the IdP header mode's
 * sign-out URL and invite acceptance. The BFF decides which mode is active;
 * the client only mirrors the shape it answers.
 */
export function authEndpoints(request: Request) {
  return {
    me(): Promise<LoginResponse> {
      return request<LoginResponse>("/api/auth/me")
    },

    login(user: string, password: string): Promise<LoginResponse> {
      return request<LoginResponse>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ user, password }),
      })
    },

    /**
     * Session mode clears the cookie (no body); header mode returns the
     * Authentik end-session URL the SPA must navigate to.
     */
    logout(): Promise<void | LogoutResponse> {
      return request<void | LogoutResponse>("/api/auth/logout", { method: "POST" })
    },

    /**
     * Public, one-time invite acceptance. Header mode has no password: the BFF
     * binds the gate's trusted identity instead of setting a cookie.
     */
    acceptInvite(
      body: InviteAcceptRequest | InviteAcceptHeaderRequest,
    ): Promise<LoginResponse> {
      return request<LoginResponse>("/api/auth/invite/accept", {
        method: "POST",
        body: JSON.stringify(body),
      })
    },
  }
}
