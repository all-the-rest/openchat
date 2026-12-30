/**
 * A failure the BFF can map onto a stable HTTP status. `unsupported` means the
 * host has no such capability at all (the surface is absent); `unavailable`
 * means the capability exists but the host did not answer.
 */
export type BackendErrorCode = "not_found" | "conflict" | "invalid" | "unsupported" | "unavailable" | "payload_too_large"

/** A failure the BFF can map onto a stable HTTP status. */
export class BackendError extends Error {
  readonly code: BackendErrorCode

  constructor(code: BackendErrorCode, message: string) {
    super(message)
    this.name = "BackendError"
    this.code = code
  }
}
