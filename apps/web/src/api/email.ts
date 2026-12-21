import type {
  EmailAccountCreate,
  EmailAccountSummary,
  EmailAccountUpdate,
  EmailSenderPolicy,
  EmailSettings,
  EmailTestResult,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

const accountPath = (id: string) => `/api/email/accounts/${encodeURIComponent(id)}`

/**
 * Mailbox configuration endpoints (#161). Credentials travel write-only:
 * every response is a summary with `hasSecret`, and nothing here reads a
 * stored secret back.
 */
export function emailEndpoints(request: Request) {
  return {
    /** This principal's mailboxes, sender policy and whether it is active. */
    emailSettings(): Promise<EmailSettings> {
      return request<EmailSettings>("/api/email")
    },

    /** Creates one mailbox; the body may carry a credential exactly once. */
    createEmailAccount(input: EmailAccountCreate): Promise<EmailAccountSummary> {
      return request<EmailAccountSummary>("/api/email/accounts", {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    /** Partial update; an omitted credential keeps the stored one. */
    updateEmailAccount(id: string, input: EmailAccountUpdate): Promise<EmailAccountSummary> {
      return request<EmailAccountSummary>(accountPath(id), {
        method: "PATCH",
        body: JSON.stringify(input),
      })
    },

    deleteEmailAccount(id: string): Promise<{ ok: boolean }> {
      return request<{ ok: boolean }>(accountPath(id), { method: "DELETE" })
    },

    saveEmailPolicy(policy: EmailSenderPolicy): Promise<EmailSenderPolicy> {
      return request<EmailSenderPolicy>("/api/email/policy", {
        method: "PUT",
        body: JSON.stringify(policy),
      })
    },

    /** One authenticated IMAP/SMTP probe; the answer is a fixed code only. */
    testEmailAccount(id: string): Promise<EmailTestResult> {
      return request<EmailTestResult>(`${accountPath(id)}/test`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },
  }
}
