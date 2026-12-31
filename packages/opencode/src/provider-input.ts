import type { ProviderFormAnswer } from "@openchat/contracts"

/** Kind of provider attempt the browser is polling. */
export type ProviderOAuthStatus = "pending" | "complete" | "failed" | "expired"

export interface ProviderKeyInput {
  providerID: string
  methodID?: string
  /** Forwarded to the host exactly once; adapters must not retain it. */
  key: string
  answer?: ProviderFormAnswer
  label?: string
}

export interface ProviderOAuthInput {
  providerID: string
  methodID: string
  answer?: ProviderFormAnswer
  label?: string
}

export interface ProviderAttemptInput {
  providerID: string
  attemptID: string
  code?: string
}
