/**
 * Errors of the account store and its file layer (#94).
 *
 * One class with a stable `code` keeps the route layer from matching on
 * messages, and keeps "corrupt store" (a boot failure) in the same shape as
 * "email taken" (a request failure).
 */

export type AccountStoreErrorCode =
  | "account_store_corrupt"
  | "email_taken"
  | "external_id_ambiguous"
  | "external_id_conflict"
  | "external_id_taken"
  | "invalid_external_id"
  | "invalid_email"
  | "invalid_password_hash"
  | "invite_invalid"
  | "invite_expired"
  | "invite_used"

export class AccountStoreError extends Error {
  readonly code: AccountStoreErrorCode

  constructor(code: AccountStoreErrorCode, message: string) {
    super(message)
    this.name = "AccountStoreError"
    this.code = code
  }
}

/** A store that cannot be read or trusted: the boot must stop, never reset. */
export function corruptAccountStore(reason: string): AccountStoreError {
  return new AccountStoreError("account_store_corrupt", `account store is unusable: ${reason}`)
}
