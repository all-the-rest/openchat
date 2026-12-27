import type {
  GoogleLoginUrl,
  GoogleStatus,
} from "@openchat/contracts"

export const GOOGLE_STATUS_TIMEOUT_MS = 15_000

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/**
 * Google connect endpoints (#87). The BFF proxies the Hans-owned OAuth
 * surface: status words, the Hans-built login URL and disconnect. No token
 * ever travels this client — the callback pair goes browser → BFF → Hans
 * outside the JSON API, and only `code` + `state` cross there.
 */
export function googleEndpoints(request: Request) {
  return {
    /** Connected/needs_auth/disconnected plus account label and scopes. */
    async googleStatus(): Promise<GoogleStatus> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), GOOGLE_STATUS_TIMEOUT_MS)
      try {
        return await request<GoogleStatus>("/api/auth/google/status", { signal: controller.signal })
      } finally {
        clearTimeout(timer)
      }
    },

    /** Asks Hans (via the BFF) for the authorization URL to redirect to. */
    googleLoginUrl(): Promise<GoogleLoginUrl> {
      return request<GoogleLoginUrl>("/api/auth/google/login-url", {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Revokes the grant host-side and deletes the stored tokens. */
    disconnectGoogle(): Promise<void> {
      return request<void>("/api/auth/google/disconnect", {
        method: "POST",
        body: JSON.stringify({}),
      })
    },
  }
}
