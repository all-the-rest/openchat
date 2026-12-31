import type { SharedChat, ShareLink, ShareLinkStatus } from "@openchat/contracts"
import { request } from "./transport"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const sessionPath = (id: string) => `/api/sessions/${encodeURIComponent(id)}`

/**
 * Chat share links (#58). The owner-side calls mint, inspect and revoke; the
 * public read carries no cookie and works on the anonymous route.
 */
export function shareEndpoints(request: Request) {
  return {
    shareStatus(sessionID: string): Promise<ShareLinkStatus> {
      return request<ShareLinkStatus>(`${sessionPath(sessionID)}/share`)
    },

    /** Mints (and rotates) the link; the URL appears only in this answer. */
    createShare(sessionID: string): Promise<ShareLink> {
      return request<ShareLink>(`${sessionPath(sessionID)}/share`, {
        method: "POST",
        body: "{}",
      })
    },

    revokeShare(id: string): Promise<{ ok: true }> {
      return request<{ ok: true }>(`/api/shares/${encodeURIComponent(id)}`, {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      })
    },

    /** Anonymous read of `/shared/<token>`. */
    sharedChat(token: string): Promise<SharedChat> {
      return request<SharedChat>(`/api/share/${encodeURIComponent(token)}`)
    },
  }
}

export type ShareApi = ReturnType<typeof shareEndpoints>

export const shareApi: ShareApi = shareEndpoints(request)
