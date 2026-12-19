import type {
  AccountListResponse,
  AccountRole,
  AccountUpdateResponse,
  InviteCreateResponse,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/** Account ids are opaque BFF ids, encoded like any other path segment. */
const accountPath = (id: string) => `/api/accounts/${encodeURIComponent(id)}`

/**
 * Account administration (#94): the overview, role assignment and
 * enable/disable. The BFF enforces every permission; the UI only mirrors it.
 */
export function accountEndpoints(request: Request) {
  return {
    accounts(): Promise<AccountListResponse> {
      return request<AccountListResponse>("/api/accounts")
    },

    setAccountRole(id: string, role: AccountRole): Promise<AccountUpdateResponse> {
      return request<AccountUpdateResponse>(`${accountPath(id)}/role`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      })
    },

    setAccountDisabled(id: string, disabled: boolean): Promise<AccountUpdateResponse> {
      return request<AccountUpdateResponse>(`${accountPath(id)}/disabled`, {
        method: "PATCH",
        body: JSON.stringify({ disabled }),
      })
    },

    /**
     * Mints a one-time invite. The raw token exists only in this response; the
     * caller must show it to the admin immediately and never store it.
     */
    createInvite(): Promise<InviteCreateResponse> {
      return request<InviteCreateResponse>("/api/accounts/invites", {
        method: "POST",
        body: "{}",
      })
    },
  }
}
